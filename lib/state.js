/**
 * Durable work-environment state and request validation.
 *
 * The state is one small JSON document in `$DSH_HOME`:
 *
 * ```json
 * { "version": 1, "mode": "wsl", "distro": "Ubuntu", "linuxPath": "/home/me/proj", "updatedAt": "..." }
 * ```
 *
 * `local` stores no directory; `wsl` stores the distribution and the Linux
 * directory the workspace should open. Validation is shared by the settings
 * route and the model-facing tool so both reject the same requests.
 */

import { randomBytes } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'

import { isValidDistroName, normalizeDistroName, normalizeLinuxPath, WorkEnvironmentError } from './paths.js'

/** Current persisted schema version. */
export const STATE_VERSION = 1

/** The two selectable work environments. */
export const MODES = ['local', 'wsl']

/** File name of the durable state inside the Harness home. */
export const STATE_FILE = 'work-environment.json'

/** File name of the last diagnostics snapshot inside the Harness home. */
export const DIAGNOSTICS_FILE = 'work-environment.diagnostics.json'

/** File name of the Workspace records this plugin created, inside the Harness home. */
export const OWNED_WORKSPACES_FILE = 'work-environment.workspaces.json'

/**
 * The default state: the local Windows computer.
 * @returns {{version: number, mode: string, distro: null, linuxPath: null, updatedAt: null}} default state.
 */
export function defaultState() {
  return { version: STATE_VERSION, mode: 'local', distro: null, linuxPath: null, updatedAt: null }
}

/**
 * Whether a value is a plain object.
 * @param {unknown} value - candidate.
 * @returns {boolean} true for a non-array object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Parse one persisted document, returning `undefined` for anything invalid.
 * A corrupt state document degrades to the default instead of failing startup.
 * @param {unknown} raw - parsed JSON value.
 * @returns {{version: number, mode: string, distro: string | null, linuxPath: string | null, updatedAt: string | null} | undefined} state.
 */
export function parseState(raw) {
  if (!isRecord(raw) || raw.version !== STATE_VERSION) return undefined
  if (!MODES.includes(raw.mode)) return undefined
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null
  if (raw.mode === 'local') return { version: STATE_VERSION, mode: 'local', distro: null, linuxPath: null, updatedAt }
  if (typeof raw.distro !== 'string' || !isValidDistroName(raw.distro.trim())) return undefined
  if (typeof raw.linuxPath !== 'string') return undefined
  let linuxPath
  try {
    linuxPath = normalizeLinuxPath(raw.linuxPath)
  } catch {
    return undefined
  }
  return { version: STATE_VERSION, mode: 'wsl', distro: raw.distro.trim(), linuxPath, updatedAt }
}

/**
 * Read the durable state document, falling back to the default on any failure.
 * @param {string} path - absolute state file path.
 * @returns {Promise<{state: object, problem: string | undefined}>} parsed state and
 *   the problem that forced the fallback, if any.
 */
export async function readStateFile(path) {
  const fallback = { state: defaultState(), problem: undefined }
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    return { state: defaultState(), problem: `state file is unreadable: ${errorMessage(error)}` }
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return { state: defaultState(), problem: 'state file is not valid JSON; using the local computer' }
  }
  const state = parseState(raw)
  if (state === undefined) return { state: defaultState(), problem: 'state file has an unsupported shape; using the local computer' }
  return { state, problem: undefined }
}

/**
 * Write one JSON document through a sibling temporary file and an atomic rename,
 * so a crash or a killed process leaves either the old or the new document.
 * @param {string} path - absolute destination path.
 * @param {unknown} value - JSON-serializable value.
 */
async function writeDocument(path, value) {
  const temporary = `${path}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

/**
 * Persist the state document atomically.
 * @param {string} path - absolute state file path.
 * @param {object} state - state to persist.
 */
export async function writeStateFile(path, state) {
  await writeDocument(path, state)
}

/**
 * Read the Workspace records this plugin created in earlier runs.
 * @param {string} path - absolute ownership file path.
 * @returns {Promise<Array<{id: string, path: string}>>} owned Workspace records.
 */
export async function readOwnedWorkspaces(path) {
  let raw
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return []
  }
  if (!isRecord(raw) || raw.version !== STATE_VERSION || !Array.isArray(raw.owned)) return []
  return raw.owned
    .filter((entry) => isRecord(entry) && typeof entry.id === 'string' && entry.id.length > 0
      && typeof entry.path === 'string' && entry.path.length > 0)
    .map((entry) => ({ id: entry.id, path: entry.path }))
}

/**
 * Persist the Workspace records this plugin created.
 * @param {string} path - absolute ownership file path.
 * @param {Array<{id: string, path: string}>} owned - owned Workspace records.
 */
export async function writeOwnedWorkspaces(path, owned) {
  await writeDocument(path, { version: STATE_VERSION, owned })
}

/**
 * Validate and normalize one settings/tool request into a complete next state.
 * @param {unknown} body - request body (`{ mode, distro?, linuxPath? }`).
 * @param {{platform: string, distros: readonly string[]}} context - host platform and
 *   the distributions the last probe found.
 * @returns {{version: number, mode: string, distro: string | null, linuxPath: string | null, updatedAt: string}} next state.
 * @throws {WorkEnvironmentError} when the request is invalid.
 */
export function normalizeApplyRequest(body, context) {
  if (!isRecord(body)) throw new WorkEnvironmentError('bad-request', 'body must be a JSON object')
  if (!MODES.includes(body.mode)) {
    throw new WorkEnvironmentError('bad-request', 'mode must be "local" or "wsl"')
  }
  const updatedAt = new Date().toISOString()
  if (body.mode === 'local') {
    return { version: STATE_VERSION, mode: 'local', distro: null, linuxPath: null, updatedAt }
  }
  if (context.platform !== 'win32') {
    throw new WorkEnvironmentError('unsupported-platform', 'WSL is available only when the harness runs on Windows')
  }
  if (typeof body.distro !== 'string' || body.distro.trim().length === 0) {
    throw new WorkEnvironmentError('missing-distro', 'a WSL distribution name is required')
  }
  const distro = body.distro.trim()
  const known = context.distros ?? []
  if (known.length > 0) {
    const canonical = known.find((name) => name.toLowerCase() === distro.toLowerCase())
    if (canonical === undefined) {
      throw new WorkEnvironmentError(
        'unknown-distro',
        `WSL distribution "${distro}" was not found; installed: ${known.join(', ')}`,
      )
    }
    return wslState(canonical, body.linuxPath, updatedAt)
  }
  // Without a probe result the name cannot be matched against a live list, so
  // it must at least be a safe single UNC/wsl.exe argument.
  return wslState(normalizeDistroName(distro), body.linuxPath, updatedAt)
}

/**
 * Build the WSL branch of a validated state.
 * @param {string} distro - distribution name.
 * @param {unknown} linuxPath - requested Linux directory.
 * @param {string} updatedAt - ISO timestamp.
 * @returns {object} complete state.
 */
function wslState(distro, linuxPath, updatedAt) {
  if (typeof linuxPath !== 'string' || linuxPath.trim().length === 0) {
    throw new WorkEnvironmentError('missing-path', 'a WSL directory path is required')
  }
  return {
    version: STATE_VERSION,
    mode: 'wsl',
    distro,
    linuxPath: normalizeLinuxPath(linuxPath),
    updatedAt,
  }
}

/**
 * Render a thrown value without assuming `Error`.
 * @param {unknown} error - thrown value.
 * @returns {string} message text.
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}
