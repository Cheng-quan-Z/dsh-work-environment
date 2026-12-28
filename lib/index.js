import { randomUUID } from 'node:crypto'
/**
 * `@dsh-external/dsh-work-environment` — Host half.
 *
 * Adds a **work environment** choice — the local Windows computer or a WSL
 * distribution — and makes that choice real for the agent:
 *
 * 1. it owns one durable state document (`$DSH_HOME/work-environment.json`);
 * 2. it probes `wsl.exe` (version, distributions, and the WSL filesystem) and
 *    keeps a diagnostics snapshot for the settings row;
 * 3. it registers the model-facing `wsl_bash` tool, which runs every command
 *    inside the selected distribution through `ctx.subprocess` — a host-side
 *    spawn, because the Windows sandbox token cannot reach the WSL service;
 * 4. it guards the tool surface so exactly one shell family is usable per
 *    environment: `wsl_bash` in WSL, `pwsh`/`bash` on the local computer;
 * 5. it contributes a WSL runtime-context section and, on applying WSL, opens
 *    the chosen Linux directory as a Workspace through its Windows UNC
 *    spelling (`\\wsl.localhost\<distro>\...`) so the existing file tools read
 *    and write those files with no new filesystem provider;
 * 6. it serves the Web routes the General-settings row calls, and a
 *    `work_environment` tool so a user can switch from chat (approval-gated).
 *
 * @module @dsh-external/dsh-work-environment
 */

import { existsSync } from 'node:fs'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, posix } from 'node:path'

import {
  DEFAULT_MOUNT_ROOT,
  linuxToUncPath,
  linuxWorkdirFor,
  normalizeDistroName,
  normalizeLinuxPath,
  parseWslUncPath,
  resolveWorkdir,
  WorkEnvironmentError,
} from './paths.js'
import {
  defaultState,
  DIAGNOSTICS_FILE,
  normalizeApplyRequest,
  OWNED_WORKSPACES_FILE,
  readOwnedWorkspaces,
  readStateFile,
  STATE_FILE,
  writeOwnedWorkspaces,
  writeStateFile,
} from './state.js'

/** Loader entry id and plugin name. */
export const name = 'dsh-work-environment'

/**
 * Hard dependencies: the Web route carrier, host-side process spawning, the
 * tool registry, and the prompt registry. The session directory owner
 * (`workingDirectory`) is looked up lazily: older DSH builds do not ship it,
 * and a hard inject on a missing service would keep this plugin from ever
 * starting (the failure mode of 0.2.0 on such builds).
 */
export const inject = ['webServer', 'subprocess', 'tools', 'systemPrompt']

/** Settings row route. */
const STATE_ROUTE = '/work-environment/state'
/** Apply-one-environment route. */
const APPLY_ROUTE = '/work-environment/apply'
/** Re-probe route. */
const REFRESH_ROUTE = '/work-environment/refresh'
/** Diagnostics route proving WSL filesystem + shell access. */
const CHECK_ROUTE = '/work-environment/check'
/** Maintenance route: forget the workspace record this plugin created. */
const RESET_WORKSPACE_ROUTE = '/work-environment/reset-workspace'
/** Directory browsing route for the new-session WSL picker. */
const LIST_ROUTE = '/work-environment/list'
/** One bounded request body. */
const MAX_BODY_BYTES = 64 * 1024
/** Default command deadline. */
const DEFAULT_TIMEOUT_MS = 120_000
/** Cap for a per-call deadline override. */
const MAX_TIMEOUT_MS = 600_000
/** Per-stream in-memory output cap. */
const MAX_OUTPUT_BYTES = 64_000
/** Per-stream spill-file cap: the full output lands on disk up to this size. */
const MAX_SPILL_BYTES = 64 * 1024 * 1024
/** Grace period handed to the subprocess provider. */
const GRACE_MS = 3_000
/** A command that starts WSL may need a moment. */
const WSL_SETTLE_MS = 20_000

/**
 * Look one optional Host Service up without failing when it is absent.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} key - Service name.
 * @returns {any} the service instance, or `undefined`.
 */
function service(ctx, key) {
  try {
    return ctx.get(key)
  } catch {
    return undefined
  }
}

/** Render a thrown value without assuming `Error`. */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/** A structured error a route reports with its own HTTP status. */
class RouteError extends Error {
  /**
   * @param {number} status - HTTP status.
   * @param {string} code - machine-readable code.
   * @param {string} message - human-readable message.
   */
  constructor(status, code, message) {
    super(message)
    this.name = 'RouteError'
    this.status = status
    this.code = code
  }
}

/**
 * Refuse any request the composition did not already admit.
 *
 * DSH 0.3.x registers these routes with `auth: 'required'`; webServer answers
 * unauthenticated and cross-origin requests itself and passes the admitted
 * `peer` to the handler. Older comps expose `connection.requestRejection`.
 * When neither signal is available the request is refused (fail closed).
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {unknown} peer - authenticated peer supplied by the 0.3.x route carrier.
 * @returns {boolean} true when the request may proceed.
 */
function admitted(ctx, req, res, peer) {
  const connection = service(ctx, 'connection')
  if (typeof connection?.requestRejection === 'function') {
    const rejection = connection.requestRejection(req)
    if (rejection === undefined) return true
    res.statusCode = rejection
    res.setHeader('cache-control', 'no-store')
    res.end()
    return false
  }
  if (peer !== undefined) return true
  res.statusCode = 401
  res.setHeader('cache-control', 'no-store')
  res.end()
  return false
}

/**
 * Answer one JSON payload without caching (every outcome is a live fact).
 * @param {import('node:http').ServerResponse} res - response.
 * @param {number} status - HTTP status.
 * @param {unknown} payload - JSON-serializable payload.
 */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/**
 * 405 with the one method a route supports.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {string} allow - supported method name.
 */
function sendMethodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

/**
 * Collect a bounded request body as UTF-8 text.
 * @param {import('node:http').IncomingMessage} req - request.
 * @returns {Promise<string | null>} body text, or `null` past the ceiling.
 */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/**
 * Content type must be JSON (parameters allowed) before parsing.
 * @param {import('node:http').IncomingMessage} req - request.
 * @returns {boolean} whether the request carries a JSON body.
 */
function isJson(req) {
  const header = req.headers['content-type']
  return typeof header === 'string' && header.split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

/** Decode console output that may be UTF-8 or UTF-16LE (wsl.exe management output is UTF-16). */
function decodeConsole(buffer) {
  if (buffer === undefined || buffer.length === 0) return ''
  const text = buffer.includes(0) ? buffer.toString('utf16le') : buffer.toString('utf8')
  return text.replace(/^\uFEFF/u, '').replaceAll('\u0000', '')
}

/** Split `wsl -l -q` output into distribution names. */
function splitDistros(text) {
  return text
    .split(/[\r\n]+/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

/** Extract the first dotted version number from a probe output. */
function parseWslVersion(text) {
  const match = /(\d+\.\d+\.\d+(?:\.\d+)?)/u.exec(text)
  return match === null ? null : match[1]
}

/** POSIX single-quote one path for a fixed internal command line. */
function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

/** Read one collected stream without throwing. */
function readCollected(reader) {
  if (reader === undefined) return { text: '', lossy: false, spillPath: undefined }
  try {
    return reader.readFrom(0)
  } catch {
    return { text: '', lossy: false, spillPath: undefined }
  }
}

/**
 * Render one finished WSL run exactly the way the shipped bash tool renders a
 * shell result: body (or `(no output)`), then the conditional markers.
 * @param {{stdout: object, stderr: object, exitCode: number | null, signal: string | null, timedOut: boolean, timeoutMs: number}} result - finished run.
 * @returns {string} model-facing text.
 */
function renderWslResult(result) {
  const out = result.stdout.text ?? ''
  const err = result.stderr.text ?? ''
  let body = out
  if (err.length > 0) {
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += `[stderr]\n${err}`
  }
  if (result.stdout.lossy === true) {
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += `[output truncated; full output: ${result.stdout.spillPath ?? '(unavailable)'}]`
  }
  if (result.stderr.lossy === true) {
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += `[stderr truncated; full stderr: ${result.stderr.spillPath ?? '(unavailable)'}]`
  }
  if (body.length === 0) body = '(no output)'
  const markers = []
  if (result.timedOut) markers.push(`[timed out after ${result.timeoutMs}ms]`)
  if (result.signal !== null && result.signal !== undefined) markers.push(`[killed by signal: ${String(result.signal)}]`)
  else if (result.exitCode !== null && result.exitCode !== undefined && result.exitCode !== 0) {
    markers.push(`[exit code: ${String(result.exitCode)}]`)
  }
  if (markers.length === 0) return body
  if (!body.endsWith('\n')) body += '\n'
  return body + markers.join('\n')
}

/** The model-facing `wsl_bash` description (static, so the tool schema never churns). */
const WSL_BASH_DESCRIPTION = [
  'Run a bash command inside the WSL work environment and return its stdout/stderr.',
  'Each call runs `wsl.exe -d <distro> --cd <dir> -- bash -lc <command>` as a fresh shell; pass `workdir` instead of using `cd`.',
  '`workdir` may be an absolute Linux path, a Windows drive path (`C:\\...` maps to `/mnt/c/...`), or a `\\\\wsl.localhost\\<distro>\\...` workspace path.',
  'The command is killed at the deadline; background jobs have no deadline unless timeoutMs is provided.',
  'Long output is truncated to its tail; the full-output spill path is reported when available.',
  'Provide `description` before `command` in the arguments.',
  'Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked.',
  'The tool is registered in every session so the schema stays stable, but it is usable only when the session works in WSL; outside WSL the call is refused and `pwsh` is the shell tool.',
].join(' ')

/** The static work-environment prompt section: stable across sessions and switches. */
const WORK_ENVIRONMENT_PROMPT = [
  '## Work environments',
  '',
  'This harness can execute shell commands in the local Windows environment or inside a WSL distribution. The `wsl_bash` tool runs commands inside WSL; the `pwsh` tool runs them on the Windows host. A session override takes priority over workspace and default. Check work_environment status. Exactly one of the two is usable in a session: `wsl_bash` when the session workspace is a WSL folder (its working directory starts with `\\\\wsl.localhost\\<distro>\\...`) or when the Work environment setting is WSL, and `pwsh` otherwise. Call the usable tool; a refused one explains what to use instead.',
  'In a WSL session the host terminal tools (`terminal_open`, `terminal_send`) are refused as well, because they would start or drive a shell on the Windows host; run every shell command through `wsl_bash`.',
  'File tools (`read`, `write`, `edit`, `glob`, `grep`) address the same files through their Windows path, while `wsl_bash` addresses them by their Linux path: a Windows drive path maps to `/mnt/<drive>/...`, and a WSL folder maps to its own Linux directory. Inside `wsl_bash`, verify the resolved absolute target path before deleting or moving anything.',
].join('\n')

/** One raw tool definition helper: output is a single model-facing text block. */
function textTool(definition) {  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    ...definition.isConcurrencySafe === true ? { isConcurrencySafe: () => true } : {},
    execute: definition.execute,
  }
}

/** The runtime that owns state, probing, mode resources, and tool execution. */
class WorkEnvironment {
  /** @param {import('@deepseek-ai/cordis').Context} ctx - plugin context. */
  constructor(ctx) {
    this.ctx = ctx
    this.homeDir = process.env.DSH_HOME ?? join(homedir(), '.dsh')
    /** @type {{version: number, mode: string, distro: string | null, linuxPath: string | null, updatedAt: string | null}} */
    this.state = defaultState()
    this.stateProblem = undefined
    /** @type {object} */
    this.diagnostics = {
      checkedAt: null,
      platform: process.platform,
      wsl: { available: false, distros: [], version: null, error: null },
      unc: { root: null, accessible: false, error: null },
    }
    /** @type {{available: boolean, path?: string, linuxPath?: string, id?: string, title?: string, created?: boolean, error?: string} | undefined} */
    this.workspace = undefined
    /** @type {string | undefined} */
    this.wslExecutable = undefined
    /** @type {Map<string, string>} */
    this.mountRoots = new Map()
    /** @type {Map<string, string>} */
    this.homes = new Map()
    /** @type {Promise<object> | undefined} */
    this.refreshing = undefined
    this.disposed = false
    this.overrides = new WeakMap()
    this.queue = Promise.resolve()
  }

  /** Absolute path of the durable state document. */
  statePath() {
    return join(this.homeDir, STATE_FILE)
  }

  /** Absolute path of the diagnostics snapshot. */
  diagnosticsPath() {
    return join(this.homeDir, DIAGNOSTICS_FILE)
  }

  /** Absolute path of the Workspace records this plugin created. */
  ownedWorkspacesPath() {
    return join(this.homeDir, OWNED_WORKSPACES_FILE)
  }

  /** Load the durable state, degrading to the local computer on corrupt input. */
  async load() {
    const loaded = await readStateFile(this.statePath())
    this.state = loaded.state
    this.stateProblem = loaded.problem
  }

  /**
   * Register the model-facing tools and the one environment guard. Both tools
   * stay registered in every mode — only the guard changes what is callable —
   * so a mode switch never mutates the request tool schema.
   */
  registerTools() {
    const runtime = this
    // DSH 0.3.x `tools.register(tool)` accepts only the ToolDefinition; there
    // is no per-registration `when` predicate (the former second argument was
    // silently ignored). Both tools therefore stay registered in every session
    // and the guard below is the single enforcement point for which shell
    // family a session may use. The schema is static by design.
    this.ctx.tools.register(textTool({
      name: 'wsl_bash',
      description: WSL_BASH_DESCRIPTION,
      parameters: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI).',
          },
          command: { type: 'string', description: 'The bash command to execute inside WSL.' },
          workdir: {
            type: 'string',
            description: 'Working directory for this command. Defaults to the session workspace; a relative path is resolved against it. Absolute Linux paths and Windows paths are accepted.',
          },
          run_in_background: { type: 'boolean', description: 'Return a DSH job id. Use job_output and job_kill.' },
          timeoutMs: {
            type: 'number',
            description: `Timeout in milliseconds (default ${String(DEFAULT_TIMEOUT_MS)}, cap ${String(MAX_TIMEOUT_MS)}); the command is killed on expiry.`,
          },
        },
        required: ['description', 'command'],
      },
      execute: async (args, exec) => await runtime.runWslBash(args, exec),
    }))

    this.ctx.tools.register(textTool({
      name: 'work_environment',
      description: [
        'Inspect or change the DSH work environment: the local Windows computer or a WSL distribution.',
        'Use action "status" to read the current environment and WSL availability.',
        'Changing it requires user approval; prefer letting the user pick it in Settings → General → Work environment.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'use-local', 'use-wsl'],
            description: 'status reads the current environment; use-local/use-wsl switch it (approval-gated).',
          },
          distro: { type: 'string', description: 'WSL distribution name for use-wsl (defaults to the detected one).' },
          linuxPath: { type: 'string', description: 'Absolute Linux directory to open as the workspace for use-wsl.' },
        },
        required: ['action'],
      },
      execute: async (args, exec) => await runtime.runEnvironmentTool(args, exec),
    }))

    this.ctx.tools.guard((exec) => this.guardReason(exec))
  }

  /**
   * Resolve the environment one Session actually works in. A workspace under
   * `\\wsl.localhost\<distro>\...` always means WSL, regardless of the saved
   * default; otherwise the saved Work environment setting decides.
   * @param {any} agent - the calling Agent, when the call has one.
   * @returns {{mode: 'local' | 'wsl', distro?: string, linuxPath?: string, source: 'session' | 'settings'}} effective environment.
   */
  environmentFor(agent) {
    const session = agent?.session
    const override = this.overrides.get(session)
    if (override) return override
    let cwd = session?.header?.cwd
    try {
      const workingDirectory = service(this.ctx, 'workingDirectory')
      if (session !== undefined && typeof workingDirectory?.get === 'function') {
        const effective = workingDirectory.get(session)
        if (typeof effective === 'string' && effective.length > 0) cwd = effective
      }
    } catch {
      // Fall back to the recorded initial directory.
    }
    if (typeof cwd === 'string') {
      const location = parseWslUncPath(cwd)
      if (location !== undefined) {
        return { mode: 'wsl', distro: location.distro, linuxPath: location.linuxPath, source: 'session' }
      }
    }
    if (this.state.mode === 'wsl') {
      return {
        mode: 'wsl',
        distro: String(this.state.distro),
        linuxPath: this.state.linuxPath ?? undefined,
        source: 'settings',
      }
    }
    return { mode: 'local', source: 'settings' }
  }

  /**
   * Deny the shell family that does not belong to the calling Session's
   * environment; the two model-facing tools stay registered in every mode.
   * @param {{name?: string, agent?: any}} exec - tool execution.
   * @returns {string | undefined} denial reason, or `undefined` to allow.
   */
  guardReason(exec) {
    const toolName = exec?.name
    if (typeof toolName !== 'string') return undefined
    const environment = this.environmentFor(exec?.agent)
    if (environment.mode === 'wsl') {
      const where = environment.source === 'override' ? 'this session selected WSL' : environment.source === 'session' ? 'this session works in a WSL folder' : 'the Work environment setting is WSL'
      if (toolName === 'pwsh' || toolName === 'bash' || toolName === 'terminal_open' || toolName === 'terminal_send') {
        const hostAction = toolName === 'terminal_open' || toolName === 'terminal_send'
          ? `the ${toolName} tool starts or drives a terminal on the Windows host`
          : `the ${toolName} tool runs on the Windows host`
        const suffix = toolName === 'bash' ? '' : ' for every shell command'
        return `The shell environment for this session is WSL (${String(environment.distro)}) because ${where}; ${hostAction} and is unavailable. Use the wsl_bash tool${suffix} — it executes inside WSL.`
      }
      return undefined
    }
    if (toolName === 'wsl_bash') {
      return 'The shell environment for this session is the local Windows computer; wsl_bash is unavailable. Use the pwsh tool, or choose a WSL workspace when starting a session / set the Work environment to WSL in Settings → General.'
    }
    return undefined
  }

  /**
   * Enter the saved mode: open its WSL workspace, or withdraw the record.
   * @param {{openWorkspace?: boolean}} [options] - whether to open the WSL workspace.
   */
  async enterMode(options = {}) {
    const openWorkspace = options.openWorkspace !== false
    if (this.state.mode !== 'wsl') {
      this.workspace = undefined
      return
    }
    if (openWorkspace) await this.ensureWorkspace()
    else this.workspace = undefined
    this.mountRoot(this.state.distro).catch(() => {})
  }

  /** Open (or re-open) the selected Linux directory as a Workspace through its UNC spelling. */
  async ensureWorkspace() {
    if (this.state.mode !== 'wsl') {
      this.workspace = undefined
      return
    }
    const registry = service(this.ctx, 'workspaceRegistry')
    const uncPath = linuxToUncPath(String(this.state.distro), String(this.state.linuxPath))
    const base = { path: uncPath, linuxPath: String(this.state.linuxPath) }
    if (registry === undefined || typeof registry.create !== 'function') {
      this.workspace = { ...base, available: false, error: 'workspaceRegistry is not mounted' }
      return
    }
    try {
      let existing
      try {
        existing = typeof registry.resolveByPath === 'function' ? await registry.resolveByPath(uncPath) : undefined
      } catch {
        existing = null
      }
      const workspace = await registry.create(uncPath)
      const id = typeof workspace?.id === 'string' ? workspace.id : undefined
      const created = existing === undefined && typeof registry.resolveByPath === 'function'
      if (created && id !== undefined) {
        try {
          const owned = await readOwnedWorkspaces(this.ownedWorkspacesPath())
          if (!owned.some((entry) => entry.id === id)) {
            await writeOwnedWorkspaces(this.ownedWorkspacesPath(), [...owned, { id, path: uncPath }])
          }
        } catch (error) {
          console.warn(`[work-environment] could not remember ownership of workspace ${id}: ${errorMessage(error)}`)
        }
      }
      const ownedNow = id !== undefined && created
        ? true
        : id !== undefined && (await readOwnedWorkspaces(this.ownedWorkspacesPath())).some((entry) => entry.id === id)
      this.workspace = {
        ...base,
        available: true,
        created: created || ownedNow,
        ...id !== undefined ? { id } : {},
        ...typeof workspace?.title === 'string' ? { title: workspace.title } : {},
      }
    } catch (error) {
      this.workspace = { ...base, available: false, created: false, error: errorMessage(error) }
    }
  }

  /**
   * Remove only a workspace record this plugin created; files and sessions are
   * never touched. Used by tooling and by a user who wants the record gone.
   * @returns {Promise<{removed: boolean, id?: string, reason?: string}>} removal outcome.
   */
  async resetWorkspace(requestId) {
    const workspace = this.workspace
    const path = this.ownedWorkspacesPath()
    let owned = await readOwnedWorkspaces(path)
    const id = requestId ?? workspace?.id
    const target = owned.find(entry => entry.id === id)
    if (!target || (workspace && id !== workspace.id)) return { removed: false, reason: 'Select an owned workspace explicitly' }
    const registry = service(this.ctx, 'workspaceRegistry')
    if (registry === undefined || typeof registry.delete !== 'function') {
      return { removed: false, reason: 'workspaceRegistry is not mounted' }
    }
    try {
      const current = await registry.resolveByPath(target.path)
      if (current?.id !== id || await registry.delete(id) === false) return { removed: false, reason: 'Workspace changed' }
      if (target !== undefined) {
        owned = owned.filter((entry) => entry.id !== id)
        try {
          await writeOwnedWorkspaces(path, owned)
        } catch (error) {
          console.warn(`[work-environment] could not update workspace ownership: ${errorMessage(error)}`)
        }
      }
      if (this.workspace?.id === id) this.workspace = undefined
      return { removed: true, id }
    } catch (error) {
      return { removed: false, id, reason: errorMessage(error) }
    }
  }

  /** Resolve `wsl.exe` once. */
  async resolveWslExecutable() {
    if (this.wslExecutable !== undefined) return this.wslExecutable
    const candidates = []
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR
    if (typeof systemRoot === 'string' && systemRoot.length > 0) candidates.push(join(systemRoot, 'System32', 'wsl.exe'))
    candidates.push(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'WSL', 'wsl.exe'))
    for (const candidate of candidates) if (existsSync(candidate)) {
      this.wslExecutable = candidate
      return candidate
    }
    try {
      this.wslExecutable = await this.ctx.subprocess.resolveExecutable('wsl.exe')
      return this.wslExecutable
    } catch (error) {
      throw new WorkEnvironmentError('wsl-not-found', `wsl.exe was not found: ${errorMessage(error)}`)
    }
  }

  /**
   * Spawn one host-side command and capture both streams as bytes.
   * @param {string[]} argv - complete argv (entry 0 is the executable).
   * @param {number} timeoutMs - deadline.
   * @returns {Promise<{exitCode: number | null, signal: string | null, stdout: Buffer, stderr: Buffer, timedOut: boolean}>} outcome.
   */
  async capture(argv, timeoutMs) {
    const handle = this.ctx.subprocess.spawn({
      argv,
      env: { WSL_UTF8: "1" },
      cwd: tmpdir(),
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 2_000,
    })
    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    const maxCapture = 256 * 1024
    handle.stdout?.on('data', (chunk) => {
      if (outBytes >= maxCapture) return
      out.push(chunk)
      outBytes += chunk.byteLength
    })
    handle.stderr?.on('data', (chunk) => {
      if (errBytes >= maxCapture) return
      err.push(chunk)
      errBytes += chunk.byteLength
    })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        handle.terminate()
      } catch {
        // The provider may already own a terminated range.
      }
    }, timeoutMs)
    timer.unref?.()
    let outcome
    try {
      outcome = await handle.done
    } finally {
      clearTimeout(timer)
    }
    try {
      await handle.waitForExit()
    } catch {
      // Quiescence is best-effort for a probe.
    }
    return {
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stdout: Buffer.concat(out),
      stderr: Buffer.concat(err),
      timedOut,
    }
  }

  /**
   * Probe WSL and the WSL filesystem, publish the snapshot, and persist it.
   * Concurrent callers share the one in-flight probe.
   * @returns {Promise<object>} the diagnostics snapshot.
   */
  async refreshDiagnostics() {
    if (this.refreshing !== undefined) return await this.refreshing
    this.mountRoots.clear()
    this.homes.clear()
    this.refreshing = this.probe().finally(() => {
      this.refreshing = undefined
    })
    return await this.refreshing
  }

  /** Run one WSL probe and store its result. */
  async probe() {
    const diagnostics = {
      checkedAt: Date.now(),
      platform: process.platform,
      wsl: { available: false, distros: [], version: null, error: null },
      unc: { root: null, accessible: false, error: null },
    }
    if (process.platform !== 'win32') {
      diagnostics.wsl.error = 'WSL is available only when the harness runs on Windows.'
      this.diagnostics = diagnostics
      await this.persistDiagnostics()
      return diagnostics
    }
    let wslExe
    try {
      wslExe = await this.resolveWslExecutable()
    } catch (error) {
      diagnostics.wsl.error = errorMessage(error)
      this.diagnostics = diagnostics
      await this.persistDiagnostics()
      return diagnostics
    }
    try {
      const version = await this.capture([wslExe, '--version'], 10_000)
      diagnostics.wsl.version = parseWslVersion(decodeConsole(version.stdout))
    } catch (error) {
      diagnostics.wsl.error = `wsl.exe --version failed: ${errorMessage(error)}`
    }
    try {
      const list = await this.capture([wslExe, '-l', '-q'], 10_000)
      const distros = splitDistros(decodeConsole(list.stdout))
      if (distros.length > 0) diagnostics.wsl.distros = distros
      else if (list.exitCode !== 0) {
        const detail = decodeConsole(list.stderr).trim()
        diagnostics.wsl.error ??= `wsl.exe -l -q exited ${String(list.exitCode)}${detail.length > 0 ? `: ${detail}` : ''}`
      }
    } catch (error) {
      diagnostics.wsl.error ??= `wsl.exe -l -q failed: ${errorMessage(error)}`
    }
    diagnostics.wsl.available = diagnostics.wsl.distros.length > 0
    const target = this.state.mode === 'wsl' && typeof this.state.distro === 'string'
      ? this.state.distro
      : diagnostics.wsl.distros[0]
    if (target !== undefined) {
      const root = `\\\\wsl.localhost\\${target}`
      diagnostics.unc.root = root
      try {
        const info = await stat(root)
        diagnostics.unc.accessible = info.isDirectory()
      } catch (error) {
        diagnostics.unc.error = errorMessage(error)
      }
    }
    this.diagnostics = diagnostics
    await this.persistDiagnostics()
    return diagnostics
  }

  /** Persist the diagnostics snapshot; failure only warns. */
  async persistDiagnostics() {
    try {
      await writeFile(this.diagnosticsPath(), `${JSON.stringify(this.diagnostics, null, 2)}\n`, 'utf8')
    } catch (error) {
      console.warn(`[work-environment] could not persist diagnostics: ${errorMessage(error)}`)
    }
  }

  /**
   * Resolve the mount root of the Windows drive inside one distribution.
   * @param {string | null} distro - distribution name.
   * @returns {Promise<string>} the mount root (`/mnt` by default).
   */
  async mountRoot(distro) {
    if (distro === null) return DEFAULT_MOUNT_ROOT
    const cached = this.mountRoots.get(distro)
    if (cached !== undefined) return cached
    let root = DEFAULT_MOUNT_ROOT
    try {
      const wslExe = await this.resolveWslExecutable()
      const result = await this.capture([wslExe, '-d', distro, '--', 'wslpath', '-u', 'C:\\'], 8_000)
      const text = decodeConsole(result.stdout).trim()
      const match = /^(.*?)\/[A-Za-z]\/?$/u.exec(text)
      if (match !== null) root = match[1].length === 0 ? '/' : match[1]
    } catch {
      // A custom automount root is rare; /mnt is the documented default.
    }
    this.mountRoots.set(distro, root)
    return root
  }

  /**
   * Resolve (and cache) one distribution's home directory.
   * @param {string} distro - distribution name.
   * @returns {Promise<string>} absolute Linux home directory (`/` as a fallback).
   */
  async resolveWslHome(distro) {
    const cached = this.homes.get(distro)
    if (cached !== undefined) return cached
    let home = '/'
    try {
      const wslExe = await this.resolveWslExecutable()
      const result = await this.capture([wslExe, '-d', distro, '--', 'bash', '-lc', 'printf %s "$HOME"'], 10_000)
      const text = decodeConsole(result.stdout).trim()
      if (text.startsWith('/')) home = normalizeLinuxPath(text)
    } catch {
      // Fall back to the filesystem root; the dialog lets the user type a path.
    }
    this.homes.set(distro, home)
    return home
  }

  /**
   * Validate one distribution name against the last probe.
   * @param {unknown} value - requested distribution.
   * @returns {string} canonical distribution name.
   */
  normalizeDistro(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new WorkEnvironmentError('missing-distro', 'a WSL distribution name is required')
    }
    const requested = value.trim()
    const known = this.diagnostics.wsl.distros
    if (known.length > 0) {
      const canonical = known.find((name) => name.toLowerCase() === requested.toLowerCase())
      if (canonical === undefined) {
        throw new WorkEnvironmentError('unknown-distro', `WSL distribution "${requested}" was not found; installed: ${known.join(', ')}`)
      }
      return canonical
    }
    return normalizeDistroName(requested)
  }

  /**
   * List the direct child directories of one WSL directory through the Host
   * filesystem (the UNC spelling), for the new-session WSL picker.
   * @param {unknown} distroValue - requested distribution.
   * @param {unknown} pathValue - absolute Linux directory (omitted: the home directory).
   * @returns {Promise<{distro: string, path: string, parent: string | null, entries: string[], truncated: boolean}>} listing.
   */
  async listWslDirectory(distroValue, pathValue) {
    const distro = this.normalizeDistro(distroValue)
    const linuxPath = pathValue === undefined || pathValue === null || String(pathValue).trim() === ''
      ? await this.resolveWslHome(distro)
      : normalizeLinuxPath(String(pathValue))
    const uncPath = linuxToUncPath(distro, linuxPath)
    const fs = service(this.ctx, 'fs')
    if (fs === undefined) throw new RouteError(503, 'fs-unavailable', 'ctx.fs is not mounted')
    let entries
    try {
      const target = await fs.resolve(uncPath)
      entries = await fs.listDir(target)
    } catch (error) {
      throw new RouteError(404, 'not-found', `cannot list ${uncPath}: ${errorMessage(error)}`)
    }
    const directories = entries
      .filter((entry) => entry.type === 'directory')
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right))
    return {
      distro,
      path: linuxPath,
      parent: linuxPath === '/' ? null : posix.dirname(linuxPath),
      entries: directories.slice(0, 500),
      truncated: directories.length > 500,
    }
  }

  /**
   * Resolve one model-supplied workdir to the Linux `--cd` directory.
   * @param {unknown} workdir - model workdir.
   * @param {object} exec - tool execution.
   * @param {{distro?: string, linuxPath?: string}} environment - the effective environment.
   * @returns {Promise<string>} Linux directory.
   */
  async resolveLinuxWorkdir(workdir, exec, environment) {
    let sessionCwd
    try {
      const workingDirectory = service(this.ctx, 'workingDirectory')
      if (exec.agent !== undefined && typeof workingDirectory?.ensure === 'function') {
        sessionCwd = await workingDirectory.ensure(exec.agent, exec.signal)
      }
    } catch {
      sessionCwd = undefined
    }
    if (typeof sessionCwd !== 'string' || sessionCwd.length === 0) {
      const headerCwd = exec.agent?.session?.header?.cwd
      sessionCwd = typeof headerCwd === 'string' && headerCwd.length > 0 ? headerCwd : undefined
    }
    // A relative workdir (`src`, `../lib`) resolves against the session
    // directory before translation; absolute Linux/Windows paths stay as given.
    const resolved = resolveWorkdir(typeof workdir === 'string' ? workdir : undefined, sessionCwd)
      ?? environment.linuxPath
    const distro = String(environment.distro)
    const mountRoot = await this.mountRoot(distro)
    return linuxWorkdirFor(resolved, {
      distro,
      mountRoot,
      fallback: environment.linuxPath,
    })
  }

  /**
   * Run one command inside the calling Session's effective WSL environment.
   * @param {{command?: unknown, workdir?: unknown, timeoutMs?: unknown, description?: unknown}} args - tool arguments.
   * @param {object} exec - tool execution.
   * @returns {Promise<string>} model-facing result text.
   */
  async runWslBash(args, exec) {
    const environment = this.environmentFor(exec.agent)
    if (environment.mode !== 'wsl') {
      throw new Error('wsl_bash is unavailable: this session works on the local Windows computer. Open or start a session in a WSL workspace, or set the Work environment to WSL in Settings → General.')
    }
    const command = typeof args.command === 'string' ? args.command : ''
    if (command.trim().length === 0) throw new Error('invalid command: expected a non-empty string')
    const requested = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) && args.timeoutMs > 0
      ? Math.min(args.timeoutMs, MAX_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS
    const distro = String(environment.distro)
    const linuxWorkdir = await this.resolveLinuxWorkdir(args.workdir, exec, environment)
    const wslExe = await this.resolveWslExecutable()
    if (args.run_in_background === true) {
      const jobs = service(this.ctx, 'jobs')
      if (!jobs?.start || !exec.agent?.id) throw new Error('DSH jobs unavailable')
      exec.signal?.throwIfAborted()
      const jobId = jobs.start({
        kind: 'bash', owner: exec.agent.id, label: command, description: args.description,
        toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
        run: job => {
          const child = this.ctx.subprocess.spawn({
            argv: [wslExe, '-d', distro, '--cd', linuxWorkdir, '--', 'bash', '-lc', command],
            env: { WSL_UTF8: '1' }, cwd: tmpdir(), graceMs: GRACE_MS,
            stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }
          })
          for (const stream of [child.stdout, child.stderr]) {
            stream.setEncoding('utf8')
            stream.on('data', text => job.append(text))
          }
          let stopped = false
          const cancel = () => { stopped = true; child.terminate() }
          const timer = args.timeoutMs > 0 ? setTimeout(cancel, requested) : undefined
          const done = child.done.then(async ({ exitCode }) => {
            await child.waitForExit()
            return { status: stopped ? 'killed' : exitCode === 0 ? 'completed' : 'failed', exitCode }
          }).catch(error => ({ status: 'failed', detail: errorMessage(error) })).finally(() => clearTimeout(timer))
          return { cancel, done }
        }
      })
      return JSON.stringify({ kind: 'background', jobId, cwd: linuxWorkdir })
    }
    let handle
    try {
      handle = this.ctx.subprocess.spawn({
        env: { WSL_UTF8: "1" },
        argv: [wslExe, '-d', distro, '--cd', linuxWorkdir, '--', 'bash', '-lc', command],
        cwd: tmpdir(),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: MAX_OUTPUT_BYTES, spill: { maxBytes: MAX_SPILL_BYTES } },
          stderr: { maxBytes: MAX_OUTPUT_BYTES, spill: { maxBytes: MAX_SPILL_BYTES } },
        },
        graceMs: GRACE_MS,
        ...exec.signal === undefined ? {} : { signal: exec.signal },
      })
    } catch (error) {
      if (exec.signal?.aborted === true) throw abortError()
      throw new Error(`cannot start the WSL command: ${errorMessage(error)}`)
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        handle.terminate()
      } catch {
        // Already terminated by cancellation.
      }
    }, requested)
    timer.unref?.()
    let outcome
    try {
      outcome = await handle.done
    } catch (error) {
      if (exec.signal?.aborted === true) throw abortError()
      throw new Error(`the WSL command failed to start: ${errorMessage(error)}`)
    } finally {
      clearTimeout(timer)
    }
    if (exec.signal?.aborted === true) throw abortError()
    try {
      await handle.waitForExit()
    } catch {
      // Result text still reports the direct-command exit facts.
    }
    return renderWslResult({
      stdout: readCollected(handle.collected.stdout),
      stderr: readCollected(handle.collected.stderr),
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      timedOut,
      timeoutMs: requested,
    })
  }

  /**
   * Run one `work_environment` tool call: status is read-only, changes are
   * approval-gated because leaving the local environment widens command
   * authority to the whole WSL user.
   * @param {{action?: unknown, distro?: unknown, linuxPath?: unknown}} args - tool arguments.
   * @param {object} exec - tool execution.
   * @returns {Promise<string>} model-facing text.
   */
  async runEnvironmentTool(args, exec) {
    const action = typeof args.action === 'string' ? args.action : ''
    if (action === 'status') {
      return JSON.stringify(this.statusPayload(this.environmentFor(exec?.agent)), null, 2)
    }
    if (action !== 'use-local' && action !== 'use-wsl') {
      throw new Error('invalid action: expected "status", "use-local", or "use-wsl"')
    }
    let body
    if (action === 'use-local') {
      body = { mode: 'local' }
    } else {
      // Resolve every default and validate the request shape before asking for
      // approval, so the user is never asked to approve a doomed switch.
      const now = Date.now()
      if (this.diagnostics.checkedAt === null || now - this.diagnostics.checkedAt > 60_000
        || this.diagnostics.wsl.available !== true || this.diagnostics.wsl.distros.length === 0) {
        try {
          await this.refreshDiagnostics()
        } catch (error) {
          throw new WorkEnvironmentError('wsl-unavailable', `WSL could not be probed: ${errorMessage(error)}`)
        }
      }
      if (this.diagnostics.wsl.available !== true || this.diagnostics.wsl.distros.length === 0) {
        throw new WorkEnvironmentError('wsl-unavailable', `WSL is not available: ${String(this.diagnostics.wsl.error ?? 'no WSL distribution was found')}`)
      }
      const requestedDistro = typeof args.distro === 'string'
        ? args.distro
        : (this.state.mode === 'wsl' && typeof this.state.distro === 'string' ? this.state.distro : this.diagnostics.wsl.distros[0])
      if (typeof requestedDistro !== 'string' || requestedDistro.trim().length === 0) {
        throw new WorkEnvironmentError('missing-distro', 'no WSL distribution was detected; pass distro explicitly')
      }
      const distro = this.normalizeDistro(requestedDistro)
      const candidatePath = typeof args.linuxPath === 'string'
        ? args.linuxPath
        : (this.state.distro === distro ? this.state.linuxPath : null) ?? await this.resolveWslHome(distro)
      const linuxPath = normalizeLinuxPath(candidatePath)
      body = { mode: 'wsl', distro, linuxPath }
    }
    await this.requestApproval(exec, action, body)
    const result = await this.applyRequest(body)
    return [
      `Global default applied: ${result.state.mode === 'wsl' ? `WSL (${String(result.state.distro)}) · ${String(result.state.linuxPath)}` : 'local Windows computer'}.`,
      'Current session shell: ' + this.statusPayload(this.environmentFor(exec.agent)).tools.activeShell,
      ...result.warnings.map((warning) => `Warning: ${warning}`),
    ].join('\n')
  }

  /**
   * Confirm that a WSL request names a live distribution and an existing
   * directory before anything is persisted or opened. A stale "available"
   * snapshot is refreshed first, so a removed distribution cannot be applied.
   * @param {unknown} body - original settings/tool request.
   * @param {object} request - normalized WSL request.
   * @returns {Promise<object>} the request re-normalized against fresh diagnostics.
   */
  async confirmWslRequest(body, request) {
    const stale = this.diagnostics.checkedAt === null || Date.now() - this.diagnostics.checkedAt > 60_000
    const listed = this.diagnostics.wsl.distros.some((name) => name.toLowerCase() === String(request.distro).toLowerCase())
    if (stale || this.diagnostics.wsl.available !== true || !listed) {
      try {
        await this.refreshDiagnostics()
      } catch (error) {
        throw new WorkEnvironmentError('wsl-unavailable', `WSL could not be probed: ${errorMessage(error)}`)
      }
    }
    if (this.diagnostics.wsl.available !== true || this.diagnostics.wsl.distros.length === 0) {
      throw new WorkEnvironmentError('wsl-unavailable', `WSL is not available: ${String(this.diagnostics.wsl.error ?? 'no WSL distribution was found')}`)
    }
    const confirmed = normalizeApplyRequest(body, {
      platform: process.platform,
      distros: this.diagnostics.wsl.distros,
    })
    let info
    try {
      info = await stat(linuxToUncPath(String(confirmed.distro), String(confirmed.linuxPath)))
    } catch (error) {
      throw new WorkEnvironmentError(
        'directory-unavailable',
        `WSL directory ${String(confirmed.distro)}:${String(confirmed.linuxPath)} is not accessible: ${errorMessage(error)}`,
      )
    }
    if (!info.isDirectory()) {
      throw new WorkEnvironmentError(
        'not-a-directory',
        `WSL path ${String(confirmed.distro)}:${String(confirmed.linuxPath)} exists but is not a directory`,
      )
    }
    return confirmed
  }

  /**
   * Validate, apply, persist, and re-probe one environment request.
   * @param {unknown} body - request body or tool-built body.
   * @returns {Promise<{state: object, diagnostics: object, workspace: object | undefined, warnings: string[]}>} applied outcome.
   */
  serial(fn) {
    const next = this.queue.then(fn)
    this.queue = next.catch(() => {})
    return next
  }

  applyRequest(body) {
    return this.serial(() => this.commitRequest(body))
  }

  async commitRequest(body) {
    const openWorkspace = !(typeof body === 'object' && body !== null && body.openWorkspace === false)
    let request = normalizeApplyRequest(body, {
      platform: process.platform,
      distros: this.diagnostics.wsl.distros,
    })
    if (request.mode === 'wsl') {
      request = await this.confirmWslRequest(body, request)
    }
    const previous = this.state
    let previousWorkspace = this.workspace
    this.state = request
    const warnings = []
    try {
      await this.enterMode({ openWorkspace })
      if (request.mode === 'wsl' && openWorkspace && this.workspace?.available === false) {
        throw new Error(String(this.workspace.error ?? 'the WSL workspace could not be opened'))
      }
    } catch (error) {
      this.state = previous
      try {
        await this.enterMode()
        if (this.workspace === undefined && previous.mode === 'wsl' && previousWorkspace?.available === true) {
          this.workspace = previousWorkspace
        }
      } catch (rollbackError) {
        console.warn(`[work-environment] could not restore the previous environment: ${errorMessage(rollbackError)}`)
      }
      throw new WorkEnvironmentError('apply-failed', `could not enter the requested environment: ${errorMessage(error)}`)
    }
    try {
      await writeStateFile(this.statePath(), this.state)
      this.stateProblem = undefined
    } catch (error) {
      warnings.push(`the state file was not written: ${errorMessage(error)}`)
    }
    let diagnostics = this.diagnostics
    try {
      diagnostics = await this.refreshDiagnostics()
    } catch (error) {
      warnings.push(`the WSL probe failed: ${errorMessage(error)}`)
    }
    return { state: this.state, diagnostics, workspace: this.workspace, warnings }
  }

  /** The JSON shape the settings route and the status tool share. */
  statusPayload(environment = this.environmentFor(undefined)) {
    return {
      platform: process.platform,
      state: this.state,
      stateProblem: this.stateProblem,
      diagnostics: this.diagnostics,
      workspace: this.workspace,
      environment,
      tools: {
        wslBash: 'registered',
        activeShell: environment.mode === 'wsl' ? 'wsl_bash' : 'pwsh',
      },
    }
  }

  /** Ask the composed approvers before changing the environment. */
  async requestApproval(exec, action, body) {
    if (exec.agent === undefined) throw new Error('changing the work environment requires a live session')
    const approval = service(this.ctx, 'approval')
    if (approval === undefined || typeof approval.request !== 'function') {
      throw new Error('approval is unavailable in this composition; change the work environment from Settings → General instead')
    }
    const target = action === 'use-wsl' ? 'WSL '+body.distro+' '+body.linuxPath : 'the local Windows computer'
    const outcome = await approval.request({
      agent: exec.agent,
      toolName: 'work_environment',
      callId: exec.callId,
      reason: `Switch the DSH work environment to ${target}.`,
      displayReason: {
        en: `Switch the global default environment to ${target}. Changing it changes where shell commands run.`,
        zh: `把全局默认环境切换为${action === 'use-wsl' ? target : '本地 Windows 电脑'}。切换会改变 shell 命令的执行位置。`,
      },
      signal: exec.signal,
    })
    if (outcome !== 'allowed-once') throw new Error(`the work environment change was not approved (${String(outcome)})`)
  }


  /**
   * Diagnostics that prove the WSL filesystem and shell are usable: WSL is
   * online, the UNC workspace is readable, the sandboxed `ctx.fs` can write and
   * read through that UNC spelling, and WSL sees the same file in both
   * directions.
   * @returns {Promise<{ok: boolean, checks: Array<{name: string, ok: boolean, detail: string}>}>} checks.
   */
  async runCheck() {
    const checks = []
    const push = (checkName, ok, detail) => {
      checks.push({ name: checkName, ok, detail: String(detail) })
    }
    if (process.platform !== 'win32') {
      push('platform', false, 'WSL is available only when the harness runs on Windows.')
      return { ok: false, checks }
    }
    const diagnostics = await this.refreshDiagnostics()
    push('wsl', diagnostics.wsl.available, diagnostics.wsl.available
      ? `distributions: ${diagnostics.wsl.distros.join(', ')}`
      : String(diagnostics.wsl.error ?? 'no WSL distribution found'))
    if (!diagnostics.wsl.available) return { ok: false, checks }
    const distro = this.state.mode === 'wsl' && typeof this.state.distro === 'string'
      ? this.state.distro
      : diagnostics.wsl.distros[0]
    const linuxPath = this.state.mode === 'wsl' && typeof this.state.linuxPath === 'string'
      ? this.state.linuxPath
      : '/tmp'
    let uncPath
    try {
      uncPath = linuxToUncPath(distro, linuxPath)
      const info = await stat(uncPath)
      push('workspace', info.isDirectory(), uncPath)
      if (!info.isDirectory()) return { ok: false, checks }
    } catch (error) {
      push('workspace', false, `${String(uncPath)}: ${errorMessage(error)}`)
      return { ok: false, checks }
    }
    const fileName = `.dsh-work-environment-check-${randomUUID()}`
    const uncFile = `${uncPath.replace(/[\\/]+$/u, '')}\\${fileName}`
    const linuxFile = posix.join(normalizeLinuxPath(linuxPath), fileName)
    const fs = service(this.ctx, 'fs')
    // A cold distribution can lose /tmp between the UNC write and Linux read.
    // Retry the whole round trip once, only for a missing probe.
    const probe = 'dsh-check-' + randomUUID()
    let wrote = false
    try {
      const wslExe = await this.resolveWslExecutable()
      for (let attempt = 0; attempt < 2; attempt++) {
        wrote = false
        if (!fs) throw new Error('ctx.fs is not mounted')
        await fs.writeText(await fs.resolve(uncFile), probe, undefined, undefined, {
          mode: 'workspace-write', workspaceRoot: uncPath
        })
        if (await fs.readText(await fs.resolve(uncFile)) !== probe) throw new Error('UNC readback mismatch')
        wrote = true
        const read = await this.capture([wslExe, '-d', distro, '--exec', 'sh', '-c',
          'test -e "$1" || exit 44; cat -- "$1"', 'check', linuxFile], WSL_SETTLE_MS)
        if (read.exitCode === 44 && attempt === 0 && !read.timedOut) continue
        const ok = read.exitCode === 0 && !read.timedOut && decodeConsole(read.stdout) === probe
        push('fs-write', true, uncFile)
        push('wsl-read', ok, ok ? linuxFile : read.exitCode === 44 ? 'Probe missing after retry' :
          decodeConsole(read.stderr).trim() || 'Linux readback mismatch')
        break
      }
    } catch (error) {
      push('fs-write', wrote, wrote ? uncFile : errorMessage(error))
      push('wsl-read', false, errorMessage(error))
    }
    try {
      const wslExe = await this.resolveWslExecutable()
      const marker = `wsl-check-${String(Date.now())}`
      const write = await this.capture(
        [wslExe, '-d', distro, '--', 'bash', '-lc', `printf %s ${shellQuote(marker)} > ${shellQuote(linuxFile)}`],
        WSL_SETTLE_MS,
      )
      if (write.exitCode !== 0) {
        push('wsl-write', false, decodeConsole(write.stderr).trim())
      } else {
        const text = await readFile(uncFile, 'utf8')
        push('wsl-write', text === marker, `${linuxFile} → ${uncFile}`)
      }
    } catch (error) {
      push('wsl-write', false, errorMessage(error))
    } finally {
      await rm(uncFile, { force: true }).catch(() => {})
    }
    if (this.state.mode === 'wsl') {
      // Exercise the real model-facing execution path with a fixed command, so
      // the check proves the same code the wsl_bash tool runs.
      try {
        const rendered = await this.runWslBash(
          { command: 'uname -s', description: 'Probe the WSL shell' },
          { agent: undefined, signal: undefined },
        )
        push('wsl-bash', rendered.trim().startsWith('Linux'), rendered.trim().split('\n')[0])
      } catch (error) {
        push('wsl-bash', false, errorMessage(error))
      }
    }
    return { ok: checks.every((check) => check.ok), checks }
  }
}

/** The structured abort the pipeline recognizes. */
function abortError() {
  const error = new Error('tool call aborted')
  error.name = 'AbortError'
  return error
}

/**
 * Mount the work-environment runtime: routes plus lifetime-scoped resources.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 */
export async function apply(ctx) {
  const runtime = new WorkEnvironment(ctx)
  ctx.effect(() => () => {
    runtime.disposed = true
  }, 'work-environment: lifetime')

  await runtime.load()
  runtime.registerTools()
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'work-environment',
    order: 1020,
    text: WORK_ENVIRONMENT_PROMPT,
  }), 'work-environment: prompt section')
  try {
    await runtime.enterMode()
  } catch (error) {
    console.warn(`[work-environment] could not restore the saved environment: ${errorMessage(error)}`)
  }

  const guarded = (handler) => (req, res, peer) => {
    if (!admitted(ctx, req, res, peer)) return Promise.resolve()
    return Promise.resolve()
      .then(() => handler(req, res))
      .catch((error) => {
        if (!res.headersSent) {
          const status = error instanceof RouteError ? error.status : 500
          const code = error instanceof RouteError ? error.code : 'internal'
          sendJson(res, status, { ok: false, code, message: errorMessage(error) })
        } else {
          res.destroy(error)
        }
      })
  }

  const methodGate = (req, res, allow) => {
    if (req.method === allow) return true
    sendMethodNotAllowed(res, allow)
    return false
  }

  async function parseBody(req) {
    const raw = await readBoundedBody(req)
    if (raw === null) throw new RouteError(413, 'too-large', 'Request too large')
    try {
      const body = JSON.parse(raw || '{}')
      if (body && typeof body === 'object') return body
    } catch {}
    throw new RouteError(400, 'bad-request', 'Expected JSON object')
  }

  const sessionRoute = '/work-environment/session'
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: sessionRoute, auth: 'required',
    handler: guarded(async (req, res) => {
      if (!methodGate(req, res, 'POST')) return
      if (!isJson(req)) throw new RouteError(415, 'unsupported-media-type', 'JSON required')
      const body = await parseBody(req)
      const session = service(ctx, 'sessions')?.get(body.id)
      if (!session) throw new RouteError(404, 'inactive', 'Session unavailable')
      const auto = () => {
        const old = runtime.overrides.get(session)
        runtime.overrides.delete(session)
        try { return runtime.environmentFor({session}) }
        finally { if (old) runtime.overrides.set(session, old) }
      }
      if (runtime.diagnostics.checkedAt === null) await runtime.refreshDiagnostics()
      const base = auto()
      if (body.mode === 'auto') runtime.overrides.delete(session)
      if (body.mode === 'local') runtime.overrides.set(session, {mode:'local', source:'override'})
      if (body.mode === 'wsl') {
        if (!runtime.diagnostics.wsl.distros.includes(body.distro)) throw new RouteError(400,'unknown-distro','Unknown distro')
        if (base.source === 'session' && base.distro.toLowerCase() !== body.distro.toLowerCase()) throw new RouteError(400,'distro-mismatch','Open a matching WSL workspace')
        runtime.overrides.set(session, {mode:'wsl', distro:body.distro, source:'override'})
      }
      const environment = runtime.environmentFor({session})
      sendJson(res,200,{ok:true,environment,distros:runtime.diagnostics.wsl.distros})
    })
  }), 'work-environment: session')

  const stateHandler = async (req, res) => {
    if (!methodGate(req, res, 'GET')) return
    if (runtime.diagnostics.checkedAt === null || Date.now() - runtime.diagnostics.checkedAt > 60_000) {
      try {
        await runtime.refreshDiagnostics()
      } catch (error) {
        console.warn(`[work-environment] probe failed: ${errorMessage(error)}`)
      }
    }
    sendJson(res, 200, { ok: true, ...runtime.statusPayload() })
  }

  const applyHandler = async (req, res) => {
    if (!methodGate(req, res, 'POST')) return
    if (!isJson(req)) {
      throw new RouteError(415, 'unsupported-media-type', 'content-type must be application/json')
    }
    const text = await readBoundedBody(req)
    if (text === null) throw new RouteError(413, 'payload-too-large', 'request body is too large')
    let body
    try {
      body = JSON.parse(text)
    } catch {
      throw new RouteError(400, 'bad-request', 'request body is not JSON')
    }
    try {
      const result = await runtime.applyRequest(body)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      if (error instanceof WorkEnvironmentError) {
        const status = ['unsupported-platform', 'wsl-unavailable', 'apply-failed'].includes(error.code) ? 409 : 400
        throw new RouteError(status, error.code, error.message)
      }
      throw error
    }
  }

  const refreshHandler = async (req, res) => {
    if (!methodGate(req, res, 'POST')) return
    if (!isJson(req)) {
      throw new RouteError(415, 'unsupported-media-type', 'content-type must be application/json')
    }
    const diagnostics = await runtime.refreshDiagnostics()
    sendJson(res, 200, { ok: true, diagnostics, state: runtime.state, workspace: runtime.workspace })
  }

  const checkHandler = async (req, res) => {
    if (!methodGate(req, res, 'POST')) return
    if (!isJson(req)) {
      throw new RouteError(415, 'unsupported-media-type', 'content-type must be application/json')
    }
    const result = await runtime.runCheck()
    sendJson(res, 200, { ok: true, ...result, state: runtime.state, workspace: runtime.workspace })
  }

  const resetWorkspaceHandler = async (req, res) => {
    if (!methodGate(req, res, 'POST')) return
    if (!isJson(req)) {
      throw new RouteError(415, 'unsupported-media-type', 'content-type must be application/json')
    }
    const body = await parseBody(req)
    const result = await runtime.serial(() => runtime.resetWorkspace(body.id))
    sendJson(res, 200, { ok: true, ...result, state: runtime.state })
  }

  const listHandler = async (req, res) => {
    if (!methodGate(req, res, 'POST')) return
    if (!isJson(req)) {
      throw new RouteError(415, 'unsupported-media-type', 'content-type must be application/json')
    }
    const text = await readBoundedBody(req)
    if (text === null) throw new RouteError(413, 'payload-too-large', 'request body is too large')
    let body
    try {
      body = text.trim().length === 0 ? {} : JSON.parse(text)
    } catch {
      throw new RouteError(400, 'bad-request', 'request body is not JSON')
    }
    try {
      const listing = await runtime.listWslDirectory(body?.distro, body?.linuxPath)
      sendJson(res, 200, { ok: true, ...listing })
    } catch (error) {
      if (error instanceof WorkEnvironmentError) throw new RouteError(400, error.code, error.message)
      throw error
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: STATE_ROUTE, handler: guarded(stateHandler), auth: 'required' }),
    `work-environment: GET ${STATE_ROUTE}`,
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: APPLY_ROUTE, handler: guarded(applyHandler), auth: 'required' }),
    `work-environment: POST ${APPLY_ROUTE}`,
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: REFRESH_ROUTE, handler: guarded(refreshHandler), auth: 'required' }),
    `work-environment: POST ${REFRESH_ROUTE}`,
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: CHECK_ROUTE, handler: guarded(checkHandler), auth: 'required' }),
    `work-environment: POST ${CHECK_ROUTE}`,
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: RESET_WORKSPACE_ROUTE, handler: guarded(resetWorkspaceHandler), auth: 'required' }),
    `work-environment: POST ${RESET_WORKSPACE_ROUTE}`,
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: LIST_ROUTE, handler: guarded(listHandler), auth: 'required' }),
    `work-environment: POST ${LIST_ROUTE}`,
  )

  // Probe in the background: the settings row shows a loading state, while the
  // routes above also refresh on demand.
  runtime.refreshDiagnostics().catch((error) => {
    console.warn(`[work-environment] initial probe failed: ${errorMessage(error)}`)
  })
}
