// Opt-in integration test against the REAL wsl.exe on this machine (needs an
// "Ubuntu" distribution). Drives the Host half with a node:child_process
// subprocess provider and a temporary DSH_HOME, so real state is untouched.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginDir = fileURLToPath(new URL('..', import.meta.url))
const home = await mkdtemp(join(tmpdir(), 'dshw-real-'))
process.env.DSH_HOME = home

function collector() {
  const chunks = []
  return {
    push(c) { chunks.push(c) },
    readFrom() { return { text: Buffer.concat(chunks).toString('utf8'), nextOffset: 0, lossy: false } },
  }
}

const subprocess = {
  async resolveExecutable(cmd) { return cmd },
  spawn(spec) {
    const [file, ...args] = spec.argv
    const child = spawn(file, args, { env: {...process.env,...spec.env}, cwd: spec.cwd, windowsHide: true })
    const out = collector()
    const err = collector()
    child.stdout.on('data', (c) => out.push(c))
    child.stderr.on('data', (c) => err.push(c))
    const done = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (exitCode, signal) => resolve({ exitCode, signal }))
    })
    return {
      stdout: child.stdout, stderr: child.stderr,
      collected: { stdout: out, stderr: err },
      done,
      terminate() { child.kill() },
      async waitForExit() { await done.catch(() => {}); return true },
    }
  },
}

const fsService = {
  async resolve(p) { return { p } },
  async writeText(t,text) { await writeFile(t.p,text,'utf8') },
  async readText(t) { return readFile(t.p,'utf8') },
  async listDir(t) {
    const entries = await readdir(t.p, { withFileTypes: true })
    return entries.map((e) => ({ name: e.name, type: e.isDirectory() ? 'directory' : 'file' }))
  },
}

const tools = new Map()
const registerArity = new Map()
const routes = new Map()
const guards = []
const services = { fs: fsService }
const ctx = {
  effect(run) { const c = run(); return () => c?.() },
  get: (k) => services[k],
  webServer: { register(r) { routes.set(r.path, r); return () => {} } },
  tools: {
    register(d, ...rest) { tools.set(d.name, d); registerArity.set(d.name, rest.length + 1); return () => {} },
    guard(g) { guards.push(g); return () => {} },
  },
  systemPrompt: { section() { return () => {} } },
  subprocess,
}

try {
  const { apply } = await import(pathToFileURL(join(pluginDir, 'lib', 'index.js')).href)
  await apply(ctx)
  const runtimeProbe = await new Promise((r) => setTimeout(r, 4000))
  void runtimeProbe

  const wslBash = tools.get('wsl_bash')
  const homeDir = '\\\\wsl.localhost\\Ubuntu\\tmp'
  const wslAgent = { session: { header: { cwd: homeDir } } }
  const localAgent = { session: { header: { cwd: 'C:\\Users' } } }
  assert.equal(registerArity.get('wsl_bash'), 1, 'tools.register receives only the ToolDefinition on DSH 0.3.x')
  assert.equal(registerArity.get('work_environment'), 1)
  assert.equal(routes.get('/work-environment/state').auth, 'required')
  console.log('ok - tools register with the 0.3.x single-argument API and routes declare auth: required')

  const signal = new AbortController().signal
  const uname = await wslBash.execute({ command: 'uname -s && pwd', description: 'probe' }, { agent: wslAgent, signal })
  console.log('uname/pwd ->', JSON.stringify(uname))
  assert.ok(!uname.includes('\u0000') && !uname.includes('�'))
  assert.match(uname, /^Linux\n\/tmp/u)

  let hooks, logs=''
  services.jobs = { start(spec) {
    assert.equal(spec.owner,'integration')
    hooks=spec.run({append:text=>{logs+=text}})
    return 'bash-test'
  }}
  const job = await wslBash.execute({command:'echo dsh-job-ok',description:'job',run_in_background:true},
    {agent:{...wslAgent,id:'integration'},callId:'test',signal})
  assert.equal(JSON.parse(job).jobId,'bash-test')
  assert.equal((await hooks.done).status,'completed')
  assert.match(logs,/dsh-job-ok/)
  console.log('ok - background job streamed Ubuntu output')
  const rel = await wslBash.execute({ command: 'pwd', description: 'relative', workdir: '..' }, { agent: wslAgent, signal })
  console.log('relative .. ->', JSON.stringify(rel))
  assert.equal(rel.split('[stderr]')[0].trim(), '/')

  const win = await wslBash.execute({ command: 'pwd', description: 'windows path', workdir: 'C:\\Users' }, { agent: wslAgent, signal })
  console.log('C:\\Users ->', JSON.stringify(win))
  assert.equal(win.split('[stderr]')[0].trim(), '/mnt/c/Users')

  const fail = await wslBash.execute({ command: 'echo oops >&2; exit 3', description: 'fail' }, { agent: wslAgent, signal })
  console.log('failure ->', JSON.stringify(fail))
  assert.match(fail, /\[stderr\][\s\S]*oops/u)
  assert.match(fail, /\[exit code: 3\]/u)

  const marker = `/tmp/dshw-timeout-probe-${String(process.pid)}-${String(Date.now())}`
  const timed = await wslBash.execute(
    { command: `(sleep 2; echo late > ${marker}) & sleep 20`, description: 'timeout', timeoutMs: 800 },
    { agent: wslAgent, signal },
  )
  console.log('timeout ->', JSON.stringify(timed))
  assert.match(timed, /timed out after 800ms/u)
  await new Promise((resolve) => setTimeout(resolve, 2600))
  const leaked = await wslBash.execute(
    { command: `if [ -e ${marker} ]; then echo LEAKED; rm -f ${marker}; else echo clean; fi`, description: 'check timeout cleanup' },
    { agent: wslAgent, signal },
  )
  console.log('timeout cleanup ->', JSON.stringify(leaked))
  assert.equal(leaked.split('[stderr]')[0].trim(), 'clean', 'the background writer dies with the timed-out command')
  console.log('ok - real wsl.exe execution: output, relative/Windows workdirs, exit codes, stderr, timeout')

  assert.match(String(guards[0]({ name: 'pwsh', agent: wslAgent })), /wsl_bash/)
  assert.equal(guards[0]({ name: 'pwsh', agent: localAgent }), undefined)
  assert.match(String(guards[0]({ name: 'terminal_open', agent: wslAgent })), /wsl_bash/)
  assert.equal(guards[0]({ name: 'terminal_open', agent: localAgent }), undefined)
  assert.match(String(guards[0]({ name: 'wsl_bash', agent: localAgent })), /local Windows computer/)
  assert.equal(guards[0]({ name: 'wsl_bash', agent: wslAgent }), undefined)
  console.log('ok - guard: host shell/terminal tools refused in WSL sessions, wsl_bash refused in Windows sessions')

  // Directory browser through the real UNC filesystem.
  const res = { statusCode: 0, body: '', headersSent: false, setHeader() {}, destroy() {}, end(c) { this.body += c ?? ''; this.headersSent = true } }
  const { Readable } = await import('node:stream')
  const req = Readable.from([Buffer.from(JSON.stringify({ distro: 'Ubuntu', linuxPath: '/' }))])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  await routes.get('/work-environment/list').handler(req, res, { id: 'local-user' })
  const listing = JSON.parse(res.body)
  console.log('list / ->', res.statusCode, listing.entries?.slice(0, 8))
  assert.equal(res.statusCode, 200)
  assert.ok(listing.entries.includes('home') && listing.entries.includes('tmp'))
  console.log('ok - WSL directory browser lists the real distribution root')
  res.body = ''
  res.headersSent = false
  await routes.get('/work-environment/check').handler(req,res,{id:'local-user'})
  const check=JSON.parse(res.body)
  assert.equal(check.ok,true,JSON.stringify(check.checks))
  assert.equal(check.checks.length,5)
  console.log('ok - real bidirectional diagnostic')
  console.log('\nreal-wsl: all checks passed')
} finally {
  await rm(home, { recursive: true, force: true })
}
