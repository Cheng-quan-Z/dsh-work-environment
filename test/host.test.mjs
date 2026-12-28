/**
 * In-process tests for the plugin's Host half.
 *
 * The harness fakes only the Cordis seams the plugin touches (Web routes, the
 * tool registry, the prompt registry, `ctx.subprocess`, `ctx.fs`,
 * `workspaceRegistry`, and `approval`) and drives the real `apply()` plus the
 * real route handlers and tool bodies. That exercises activation, the guard
 * matrix, durable state, the WSL probe, the workspace record, and the
 * `work_environment` approval path without touching the live harness.
 *
 * Run: node test/host.test.mjs   (Node >= 20, from the package directory)
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'

/** One fake managed child process shaped like the subprocess provider's handle. */
function createChild(argv) {
  const program = argv[0] ?? ''
  const joined = argv.join(' ')
  let stdout
  let exitCode = 0
  if (joined.includes('--version')) {
    stdout = Buffer.from('WSL 版本: 2.6.3.0\r\n内核版本: 6.6.87.2-1\r\n', 'utf16le')
  } else if (joined.includes('-l -q')) {
    stdout = Buffer.from('Ubuntu\r\nUbuntu-24.04\r\n', 'utf16le')
  } else if (joined.includes('wslpath')) {
    stdout = Buffer.from('/mnt/c/\r\n', 'utf16le')
  } else if (joined.includes('printf %s "$HOME"')) {
    stdout = Buffer.from('/tmp', 'utf8')
  } else if (joined.endsWith('-lc false')) {
    stdout = Buffer.from('', 'utf8')
  } else if (joined.includes('uname -s') || joined.includes('bash')) {
    stdout = Buffer.from('Linux\n', 'utf8')
  } else {
    stdout = Buffer.from('', 'utf8')
  }
  const outPass = new PassThrough()
  const errPass = new PassThrough()
  let done = false
  let reported = false
  let resolveDone
  const donePromise = new Promise((resolve) => {
    resolveDone = resolve
  })
  const finish = () => {
    if (done) return
    done = true
    outPass.end(stdout)
    errPass.end()
    if (!reported) {
      reported = true
      resolveDone({ exitCode, signal: null })
    }
  }
  setTimeout(finish, 0)
  const reader = (buffer) => {
    let used = false
    return {
      readFrom() {
        if (used) return { text: '', nextOffset: buffer.byteLength, lossy: false }
        used = true
        return { text: buffer.toString('utf8'), nextOffset: buffer.byteLength, lossy: false }
      },
    }
  }
  return {
    stdout: outPass,
    stderr: errPass,
    stdin: undefined,
    control: undefined,
    collected: { stdout: reader(stdout), stderr: reader(Buffer.from('')) },
    done: donePromise,
    terminate() {
      exitCode = 143
      finish()
    },
    async waitForExit() {
      return true
    },
    setExitCode(code) {
      exitCode = code
    },
    program,
  }
}

/** Minimal cordis-like context over the Service table the plugin reads. */
function createContext(services) {
  const routes = new Map()
  const tools = []
  const guards = []
  const spawns = []
  const promptSections = []
  const registerArity = new Map()
  const ctx = {
    effect(run) {
      const cleanup = run()
      return () => {
        try {
          cleanup?.()
        } catch {
          // The fake effect does not model disposal failures.
        }
      }
    },
    get(key) {
      return services[key]
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => {}
      },
    },
    tools: {
      register(definition, ...rest) {
        tools.push(definition)
        registerArity.set(definition.name, rest.length + 1)
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
    },
    systemPrompt: {
      section(section) {
        promptSections.push(section)
        return () => {}
      },
    },
    subprocess: {
      async resolveExecutable(command) {
        return command
      },
      spawn(spec) {
        spawns.push(spec)
        return createChild(spec.argv)
      },
    },
  }
  return {
    ctx,
    routes,
    tools,
    guards,
    spawns,
    promptSections,
    registerArity,
  }
}

/** Fake `node:http` request carrying an optional JSON body. */
function createRequest(body, method = 'POST') {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = Readable.from(chunks)
  req.method = method
  req.headers = method === 'POST' ? { 'content-type': 'application/json' } : {}
  return req
}

/** Fake `node:http` response that records status and body. */
function createResponse() {
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    body: '',
    setHeader(key, value) {
      this.headers[key] = value
    },
    end(chunk) {
      this.headersSent = true
      if (chunk !== undefined) this.body += chunk.toString()
    },
    destroy() {},
  }
}

/** Invoke one registered route. */
async function callRoute(routes, path, options = {}) {
  const res = createResponse()
  const req = createRequest(options.body, options.method ?? 'GET')
  if (options.headers !== undefined) req.headers = options.headers
  const peer = options.anonymous === true ? undefined : { id: 'local-user' }
  await routes.get(path).handler(req, res, peer)
  return { status: res.statusCode, json: res.body.length === 0 ? undefined : JSON.parse(res.body) }
}

// Isolate UNC metadata calls from the machine's installed distributions.
const fsp = (await import('node:fs/promises')).default
const originalStat = fsp.stat
fsp.stat = async (path,...rest) => {
  if (!String(path).includes('wsl.localhost')) return originalStat(path,...rest)
  if (path.includes('missing-directory')) throw new Error('not found')
  return {isDirectory:()=>true}
}
;(await import('node:module')).syncBuiltinESMExports()
const home = await mkdtemp(join(tmpdir(), 'dsh-work-environment-host-'))
process.env.DSH_HOME = home
const { apply, inject } = await import('../lib/index.js')

// Every hard inject must name a service the current DSH core ships; the
// session directory owner is optional (looked up through ctx.get).
assert.deepEqual([...inject].sort(), ['subprocess', 'systemPrompt', 'tools', 'webServer'], 'only always-present services are hard injects')
console.log('ok - the hard inject list names only always-present services')

const fsWrites = []
const workspaceDeletes = []
const services = {
  fs: {
    async resolve(path) {
      return { displayPath: path }
    },
    async writeText(target, content) {
      fsWrites.push({ path: target.displayPath, content })
    },
    async readText(target) {
      const entry = fsWrites.filter((write) => write.path === target.displayPath).at(-1)
      return entry?.content ?? ''
    },
    async listDir() {
      return [
        { name: 'project', type: 'directory' },
        { name: 'notes', type: 'directory' },
        { name: 'readme.md', type: 'file' },
      ]
    },
  },
  workspaceRegistry: {
    async resolveByPath() {
      return this.active
    },
    async create(path) {
      return this.active = { id: 'ws-test', title: path }
    },
    async delete(id) {
      this.active = undefined
      workspaceDeletes.push(id)
    },
  },
  approval: {
    async request() {
      return services.approvalOutcome ?? 'allowed-once'
    },
  },
  workingDirectory: {
    get(session) {
      return session?.header?.cwd
    },
    async ensure(agent) {
      return agent?.session?.header?.cwd ?? 'C:\\work'
    },
  },
}
const harness = createContext(services)

try {
  await apply(harness.ctx)
  const { routes, tools, guards } = harness

  // ---- activation -----------------------------------------------------------
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['work_environment', 'wsl_bash'], 'both model-facing tools register')
  assert.equal(guards.length, 1, 'one environment guard registers')
  const wslBash = tools.find((tool) => tool.name === 'wsl_bash')
  const environmentTool = tools.find((tool) => tool.name === 'work_environment')
  assert.ok(wslBash.parameters.properties.command, 'wsl_bash declares command')
  assert.ok(wslBash.parameters.required.includes('description'), 'wsl_bash requires description')
  assert.equal(typeof wslBash.output.render, 'function')
  assert.equal(typeof environmentTool.execute, 'function')
  assert.equal(harness.promptSections.length, 1, 'the static work-environment prompt section registers')
  assert.equal(harness.promptSections[0].name, 'work-environment')
  assert.equal(harness.promptSections[0].order, 1020)
  console.log('ok - activation registers both tools, the guard, and the prompt section')

  // ---- initial local state --------------------------------------------------
  const localGuard = guards[0]
  const localAgent = { id: 'agent-local', session: { header: { cwd: 'C:\\work' } } }
  const wslAgent = { id: 'agent-wsl', session: { header: { cwd: '\\\\wsl.localhost\\Ubuntu\\home\\me\\proj' } } }
  services.sessions = {get:id=>id==='s1'?wslAgent.session:undefined}
  const select = mode=>callRoute(routes,'/work-environment/session',{method:'POST',body:{id:'s1',mode}})
  assert.equal((await select('local')).json.environment.mode,'local')
  assert.equal(localGuard({name:'pwsh',agent:wslAgent}),undefined)
  assert.equal((await select('auto')).json.environment.mode,'wsl')
  assert.match(String(localGuard({ name: 'wsl_bash', agent: localAgent })), /local Windows computer/, 'local mode denies wsl_bash')
  assert.equal(localGuard({ name: 'pwsh', agent: localAgent }), undefined, 'local mode allows pwsh')
  assert.equal(localGuard({ name: 'terminal_open', agent: localAgent }), undefined, 'local mode keeps the host terminal tools')
  assert.match(String(localGuard({ name: 'pwsh', agent: wslAgent })), /WSL folder/, 'a WSL workspace is WSL even with the local default')
  assert.equal(localGuard({ name: 'wsl_bash', agent: wslAgent }), undefined, 'a WSL workspace allows wsl_bash')
  assert.equal(harness.registerArity.get('wsl_bash'), 1, 'DSH 0.3.x registers tools with the ToolDefinition only')
  assert.equal(harness.registerArity.get('work_environment'), 1)
  for (const path of ['/work-environment/state', '/work-environment/apply', '/work-environment/refresh',
    '/work-environment/check', '/work-environment/reset-workspace', '/work-environment/list']) {
    assert.equal(routes.get(path).auth, 'required', `${path} relies on the webServer route fence`)
  }
  const anonymous = await callRoute(routes, '/work-environment/state', { method: 'GET', anonymous: true })
  assert.equal(anonymous.status, 401, 'a request without the route carrier admission is refused')
  console.log('ok - both tools register with one argument, routes require auth, and the guard enforces the environment')
  const initial = await callRoute(routes, '/work-environment/state')
  assert.equal(initial.status, 200)
  assert.equal(initial.json.state.mode, 'local')
  assert.equal(initial.json.platform, 'win32')
  assert.equal(initial.json.diagnostics.wsl.available, true, 'the probe finds WSL')
  assert.deepEqual(initial.json.diagnostics.wsl.distros, ['Ubuntu', 'Ubuntu-24.04'])
  assert.equal(initial.json.diagnostics.wsl.version, '2.6.3.0')
  assert.equal(initial.json.tools.activeShell, 'pwsh')
  console.log('ok - the local environment serves state and the WSL probe')

  // ---- apply WSL ------------------------------------------------------------
  const applied = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'wsl', distro: 'Ubuntu', linuxPath: '/tmp' },
  })
  assert.equal(applied.status, 200, JSON.stringify(applied.json))
  assert.equal(applied.json.state.mode, 'wsl')
  assert.equal(applied.json.state.distro, 'Ubuntu')
  assert.equal(applied.json.state.linuxPath, '/tmp')
  assert.equal(applied.json.workspace.available, true)
  assert.equal(applied.json.workspace.path, '\\\\wsl.localhost\\Ubuntu\\tmp')
  assert.equal(applied.json.workspace.created, true, 'the workspace record is new to this plugin')
  const saved = JSON.parse(await readFile(join(home, 'work-environment.json'), 'utf8'))
  assert.equal(saved.mode, 'wsl', 'the durable document records the choice')
  assert.equal(harness.promptSections.length, 1, 'the prompt section stays a single static registration')
  assert.match(String(localGuard({ name: 'pwsh' })), /wsl_bash/, 'WSL mode denies pwsh')
  assert.match(String(localGuard({ name: 'bash' })), /wsl_bash/, 'WSL mode denies the Windows bash tool too')
  assert.match(String(localGuard({ name: 'terminal_open' })), /starts or drives a terminal on the Windows host/, 'WSL mode denies opening a host terminal')
  assert.match(String(localGuard({ name: 'terminal_send' })), /wsl_bash/, 'WSL mode denies sending input to a host terminal')
  assert.equal(localGuard({ name: 'wsl_bash' }), undefined, 'WSL mode allows wsl_bash')
  const diagText = await readFile(join(home, 'work-environment.diagnostics.json'), 'utf8')
  assert.ok(diagText.includes('"available": true'), 'the diagnostics snapshot persists')
  console.log('ok - applying WSL persists state, registers the prompt section, and opens the UNC workspace')

  // ---- the model-facing WSL executor ---------------------------------------
  const run = await wslBash.execute(
    { command: 'uname -s', description: 'Check the kernel name' },
    { agent: undefined, signal: undefined },
  )
  assert.equal(run.trim(), 'Linux', 'wsl_bash returns the command output')
  const lastSpawn = harness.spawns.at(-1)
  assert.ok(lastSpawn.argv.includes('--cd'), 'the command passes a workdir to wsl.exe')
  assert.equal(lastSpawn.argv[lastSpawn.argv.indexOf('--cd') + 1], '/tmp', 'without a session it runs in the selected WSL directory')
  const redirected = await wslBash.execute(
    { command: 'pwd', description: 'Check the working directory', workdir: 'C:\\work\\proj' },
    { agent: undefined, signal: undefined },
  )
  assert.equal(redirected.trim(), 'Linux')
  const redirectedSpawn = harness.spawns.at(-1)
  assert.equal(redirectedSpawn.argv[redirectedSpawn.argv.indexOf('--cd') + 1], '/mnt/c/work/proj', 'a Windows workdir maps under /mnt')
  assert.equal(redirectedSpawn.argv[1], '-d')
  assert.equal(redirectedSpawn.argv[2], 'Ubuntu')
  assert.deepEqual(redirectedSpawn.argv.slice(5, 7), ['--', 'bash'])
  assert.equal(redirectedSpawn.argv[8], 'pwd', 'the command is one argv element, never shell-quoted')
  const failed = await wslBash.execute(
    { command: 'false', description: 'Fail on purpose' },
    { agent: undefined, signal: undefined },
  )
  assert.equal(failed.trim(), '(no output)', 'a silent run renders the shipped "no output" body')
  console.log('ok - wsl_bash runs through wsl.exe with the translated workdir')

  // ---- the environment tool -------------------------------------------------
  const status = JSON.parse(await environmentTool.execute({ action: 'status' }, { agent: { id: 'agent-1' }, signal: undefined }))
  assert.equal(status.state.mode, 'wsl')
  assert.equal(status.tools.activeShell, 'wsl_bash')
  assert.equal(status.workspace.available, true)
  services.approvalOutcome = 'rejected'
  await assert.rejects(
    () => environmentTool.execute({ action: 'use-local' }, { agent: { id: 'agent-1' }, callId: 'call-1', signal: undefined }),
    /not approved/,
    'a rejected approval does not change the environment',
  )
  services.approvalOutcome = 'allowed-once'
  const switched = await environmentTool.execute(
    { action: 'use-local' },
    { agent: { id: 'agent-1' }, callId: 'call-2', signal: undefined },
  )
  assert.match(switched, /local Windows computer/)
  const back = await callRoute(routes, '/work-environment/state')
  assert.equal(back.json.state.mode, 'local')
  assert.equal(back.json.workspace, undefined, 'the WSL workspace record is cleared')
  const sessionScoped = JSON.parse(await environmentTool.execute({ action: 'status' }, { agent: wslAgent, signal: undefined }))
  assert.equal(sessionScoped.state.mode, 'local', 'the saved default is still local')
  assert.equal(sessionScoped.environment.mode, 'wsl', 'the status tool reports the calling session environment')
  assert.equal(sessionScoped.environment.source, 'session')
  assert.equal(sessionScoped.tools.activeShell, 'wsl_bash', 'a WSL workspace session is not told to use pwsh')
  console.log('ok - the environment tool reads status and switches only with approval')

  // ---- tool default path: no argument needed for an existing home directory ----
  const defaulted = await environmentTool.execute(
    { action: 'use-wsl' },
    { agent: { id: 'agent-1' }, callId: 'call-defaults', signal: undefined },
  )
  assert.match(defaulted, /WSL \(Ubuntu\) · \/tmp/, 'the first detected distribution and its home directory are chosen before approval')
  const defaultedState = await callRoute(routes, '/work-environment/state')
  assert.equal(defaultedState.json.state.mode, 'wsl')
  assert.equal(defaultedState.json.state.distro, 'Ubuntu')
  assert.equal(defaultedState.json.state.linuxPath, '/tmp')
  const backToLocal = await environmentTool.execute(
    { action: 'use-local' },
    { agent: wslAgent, callId: 'call-local-2', signal: undefined },
  )
  assert.match(backToLocal, /local Windows computer/)

  // ---- a WSL workspace drives its own environment even when the default is local ----
  const perSession = await wslBash.execute(
    { command: 'pwd', description: 'Check the session working directory' },
    { agent: wslAgent, signal: undefined },
  )
  assert.equal(perSession.trim(), 'Linux')
  const perSessionSpawn = harness.spawns.at(-1)
  assert.equal(perSessionSpawn.argv[perSessionSpawn.argv.indexOf('--cd') + 1], '/home/me/proj', 'the WSL workspace supplies the Linux working directory')
  assert.equal(perSessionSpawn.argv[perSessionSpawn.argv.indexOf('-d') + 1], 'Ubuntu', 'the session WSL folder supplies the distribution')
  await wslBash.execute(
    { command: 'ls', description: 'List a relative directory', workdir: 'src/lib' },
    { agent: wslAgent, signal: undefined },
  )
  const relativeSpawn = harness.spawns.at(-1)
  assert.equal(relativeSpawn.argv[relativeSpawn.argv.indexOf('--cd') + 1], '/home/me/proj/src/lib', 'a relative workdir resolves against the session directory')
  await wslBash.execute(
    { command: 'ls', description: 'List an absolute Linux directory', workdir: '/etc' },
    { agent: wslAgent, signal: undefined },
  )
  const absoluteSpawn = harness.spawns.at(-1)
  assert.equal(absoluteSpawn.argv[absoluteSpawn.argv.indexOf('--cd') + 1], '/etc', 'an absolute Linux workdir is used as written')
  assert.deepEqual(absoluteSpawn.stdio.stdout.spill, { maxBytes: 64 * 1024 * 1024 }, 'stdout spills its full output to disk')
  const savedWorkingDirectory = services.workingDirectory
  delete services.workingDirectory
  await wslBash.execute(
    { command: 'ls', description: 'List without the directory service', workdir: 'docs' },
    { agent: wslAgent, signal: undefined },
  )
  const headerSpawn = harness.spawns.at(-1)
  assert.equal(headerSpawn.argv[headerSpawn.argv.indexOf('--cd') + 1], '/home/me/proj/docs', 'without workingDirectory the session header cwd is used')
  services.workingDirectory = savedWorkingDirectory
  assert.match(String(localGuard({ name: 'pwsh', agent: wslAgent })), /wsl_bash/, 'the session guard denies the Windows shell')
  assert.equal(localGuard({ name: 'pwsh', agent: localAgent }), undefined, 'a Windows session keeps pwsh while another session is WSL')
  console.log('ok - a WSL workspace resolves its own distribution and Linux working directory')

  // ---- the WSL directory listing used by the new-session picker -------------
  const listing = await callRoute(routes, '/work-environment/list', {
    method: 'POST',
    body: { distro: 'Ubuntu' },
  })
  assert.equal(listing.status, 200, JSON.stringify(listing.json))
  assert.equal(listing.json.distro, 'Ubuntu')
  assert.equal(listing.json.path, '/tmp', 'an omitted path starts at the WSL home directory')
  assert.equal(listing.json.parent, '/')
  assert.deepEqual(listing.json.entries, ['notes', 'project'], 'only directories are listed, sorted')
  const rootListing = await callRoute(routes, '/work-environment/list', {
    method: 'POST',
    body: { distro: 'Ubuntu', linuxPath: '/' },
  })
  assert.equal(rootListing.status, 200)
  assert.equal(rootListing.json.parent, null, 'the filesystem root has no parent')
  const badListing = await callRoute(routes, '/work-environment/list', {
    method: 'POST',
    body: { distro: 'Nope' },
  })
  assert.equal(badListing.status, 400)
  assert.equal(badListing.json.code, 'unknown-distro')
  console.log('ok - the WSL directory listing starts at home and validates the distribution')

  // ---- re-apply WSL, then forget the workspace record ----------------------
  const reapply = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'wsl', distro: 'Ubuntu', linuxPath: '/etc' },
  })
  assert.equal(reapply.status, 200)
  const reset = await callRoute(routes, '/work-environment/reset-workspace', { method: 'POST' })
  assert.equal(reset.status, 200)
  assert.equal(reset.json.removed, true)
  assert.deepEqual(workspaceDeletes, ['ws-test'], 'only the recorded workspace id is deleted')
  const localAgain = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'local' },
  })
  assert.equal(localAgain.status, 200)
  assert.equal(localAgain.json.state.mode, 'local')
  const reapplyForRestart = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'wsl', distro: 'Ubuntu', linuxPath: '/tmp' },
  })
  assert.equal(reapplyForRestart.status, 200)
  assert.equal(reapplyForRestart.json.workspace.available, true)
  assert.equal(reapplyForRestart.json.workspace.created, true)
  await callRoute(routes, '/work-environment/apply', { method: 'POST', body: { mode: 'local' } })
  const skipped = await callRoute(routes, '/work-environment/reset-workspace', { method: 'POST' })
  assert.equal(skipped.json.removed, false)
  const resetAfterSwitch = await callRoute(routes, '/work-environment/reset-workspace', { method: 'POST', body:{id:'ws-test'} })
  assert.equal(resetAfterSwitch.status, 200)
  assert.equal(resetAfterSwitch.json.removed, true, 'ownership survives leaving the WSL mode')
  assert.equal(workspaceDeletes.at(-1), 'ws-test', 'the workspace id persisted in the ownership file is deleted')
  console.log('ok - the workspace record can be forgotten without touching files, even after a restart or local switch')

  // ---- validation -----------------------------------------------------------
  const badDistro = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'wsl', distro: 'Nope', linuxPath: '/home/me' },
  })
  assert.equal(badDistro.status, 400)
  assert.equal(badDistro.json.code, 'unknown-distro')
  const missingDirectory = await callRoute(routes, '/work-environment/apply', {
    method: 'POST',
    body: { mode: 'wsl', distro: 'Ubuntu', linuxPath: '/dsh-work-environment-missing-directory' },
  })
  assert.equal(missingDirectory.status, 400)
  assert.equal(missingDirectory.json.code, 'directory-unavailable')
  const unchanged = await callRoute(routes, '/work-environment/state')
  assert.equal(unchanged.json.state.mode, 'local', 'a missing directory is rejected before anything is persisted')
  const originalCreate = services.workspaceRegistry.create
  services.workspaceRegistry.create = async () => { throw new Error('registry refused the workspace') }
  try {
    const failedApply = await callRoute(routes, '/work-environment/apply', {
      method: 'POST',
      body: { mode: 'wsl', distro: 'Ubuntu', linuxPath: '/tmp' },
    })
    assert.equal(failedApply.status, 409)
    assert.equal(failedApply.json.code, 'apply-failed')
  } finally {
    services.workspaceRegistry.create = originalCreate
  }
  const rolledBack = await callRoute(routes, '/work-environment/state')
  assert.equal(rolledBack.json.state.mode, 'local', 'a workspace failure rolls the runtime state back')
  assert.equal(rolledBack.json.workspace, undefined, 'no half-opened workspace is left behind')
  const savedAfterFailure = JSON.parse(await readFile(join(home, 'work-environment.json'), 'utf8'))
  assert.equal(savedAfterFailure.mode, 'local', 'the durable state was never written with the failed request')
  const badMethod = await callRoute(routes, '/work-environment/apply', { method: 'GET' })
  assert.equal(badMethod.status, 405)
  for (const path of ['/work-environment/apply', '/work-environment/refresh', '/work-environment/check',
    '/work-environment/reset-workspace', '/work-environment/list']) {
    const wrong = await callRoute(routes, path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: {} })
    assert.equal(wrong.status, 415, `${path} requires a JSON content-type`)
    assert.equal(wrong.json.code, 'unsupported-media-type')
  }
  const badType = createResponse()
  const wrongRequest = createRequest({ mode: 'local' })
  wrongRequest.headers = { 'content-type': 'text/plain' }
  await routes.get('/work-environment/apply').handler(wrongRequest, badType, { id: 'local-user' })
  assert.equal(badType.statusCode, 415)
  console.log('ok - invalid requests are rejected with stable codes')
} finally {
  await rm(home, { recursive: true, force: true })
}

console.log('\nhost: all checks passed')
