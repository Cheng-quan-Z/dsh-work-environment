/**
 * Pure translation between the Windows host and a WSL distribution.
 *
 * The work environment keeps ONE model-visible filesystem (the Windows host's),
 * so every WSL interaction is a spelling translation:
 *
 * - a Windows drive path (`C:\Users\me\proj`) becomes `/mnt/c/Users/me/proj`;
 * - a WSL UNC path (`\\wsl.localhost\Ubuntu\home\me`) becomes `/home/me`;
 * - an already-Linux absolute path is used as written.
 *
 * Nothing here touches the filesystem or the shell; the Host half turns these
 * spellings into `wsl.exe --cd` arguments.
 */

import { posix, win32 } from 'node:path'

/** UNC servers Windows uses to expose WSL distributions. */
export const WSL_UNC_SERVERS = ['wsl.localhost', 'wsl$']

/** Default WSL automount root for Windows drives. */
export const DEFAULT_MOUNT_ROOT = '/mnt'

/**
 * Distribution names are used as one UNC share component and as a `wsl.exe -d`
 * argument, so only a conservative single-component spelling is accepted when
 * a name cannot be checked against a live probe.
 */
const DISTRO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u

/**
 * Whether a value is a safe single-component WSL distribution name.
 * @param {unknown} value - candidate name.
 * @returns {boolean} true when the name is acceptable.
 */
export function isValidDistroName(value) {
  return typeof value === 'string' && DISTRO_NAME.test(value)
}

/**
 * Validate and trim one distribution name.
 * @param {unknown} value - candidate name.
 * @returns {string} the trimmed name.
 * @throws {WorkEnvironmentError} when the name is missing or unsafe.
 */
export function normalizeDistroName(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WorkEnvironmentError('missing-distro', 'a WSL distribution name is required')
  }
  const name = value.trim()
  if (!isValidDistroName(name)) {
    throw new WorkEnvironmentError(
      'invalid-distro',
      `"${name}" is not a valid WSL distribution name (use letters, digits, ".", "_" and "-")`,
    )
  }
  return name
}

/** A rejected translation or work-environment request. */
export class WorkEnvironmentError extends Error {
  /**
   * @param {string} code - stable machine-readable code.
   * @param {string} message - human-readable explanation.
   */
  constructor(code, message) {
    super(message)
    this.name = 'WorkEnvironmentError'
    this.code = code
  }
}

/**
 * Whether a value is an absolute POSIX path.
 * @param {unknown} value - candidate.
 * @returns {boolean} true for a string starting with `/`.
 */
export function isLinuxAbsolutePath(value) {
  return typeof value === 'string' && value.startsWith('/')
}

/**
 * Whether a value looks like a Windows absolute path (drive or UNC).
 * @param {unknown} value - candidate.
 * @returns {boolean} true for `C:\...`, `C:/...`, or `\\server\share`.
 */
export function isWindowsAbsolutePath(value) {
  return typeof value === 'string'
    && (win32.isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value) || /^[\\/]{2}/u.test(value))
}

/**
 * Validate and canonicalize an absolute Linux directory path.
 * @param {unknown} value - candidate path.
 * @returns {string} the normalized absolute path (`/` stays `/`).
 * @throws {WorkEnvironmentError} when the path is missing, relative, or multiline.
 */
export function normalizeLinuxPath(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WorkEnvironmentError('invalid-path', 'a WSL directory path is required')
  }
  if (value.includes('\u0000') || /[\r\n]/u.test(value)) {
    throw new WorkEnvironmentError('invalid-path', 'the WSL directory path contains a forbidden character')
  }
  const trimmed = value.trim()
  if (!trimmed.startsWith('/')) {
    throw new WorkEnvironmentError('invalid-path', `"${trimmed}" is not an absolute Linux path (it must start with "/")`)
  }
  const normalized = posix.normalize(trimmed)
  if (!normalized.startsWith('/')) {
    throw new WorkEnvironmentError('invalid-path', `"${trimmed}" does not resolve to an absolute Linux path`)
  }
  return normalized.length > 1 && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

/**
 * Translate a Linux directory path into the WSL UNC spelling Windows can read.
 * @param {string} distro - distribution name.
 * @param {string} linuxPath - absolute Linux path.
 * @returns {string} `\\wsl.localhost\<distro>\<path>` (or `\\wsl.localhost\<distro>` for `/`).
 */
export function linuxToUncPath(distro, linuxPath) {
  const name = normalizeDistroName(distro)
  const normalized = normalizeLinuxPath(linuxPath)
  const suffix = normalized === '/' ? '' : normalized.replaceAll('/', '\\')
  return `\\\\${WSL_UNC_SERVERS[0]}\\${name}${suffix}`
}

/**
 * Parse a WSL UNC path into its distribution and Linux path.
 * @param {unknown} value - candidate Windows path.
 * @returns {{distro: string, linuxPath: string} | undefined} parsed parts, or
 *   `undefined` when the value is not a WSL UNC path.
 */
export function parseWslUncPath(value) {
  if (typeof value !== 'string') return undefined
  // Accept the extended-length spelling Node's realpath may produce.
  const plain = value.replace(/^\\\\\?\\UNC\\/iu, '\\\\')
  const match = /^[\\/]{2}([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/u.exec(plain)
  if (match === null) return undefined
  const server = match[1].toLowerCase()
  if (!WSL_UNC_SERVERS.includes(server)) return undefined
  const rest = (match[3] ?? '').replace(/[\\/]+$/u, '')
  const linuxPath = normalizeLinuxPath(`/${rest.replaceAll('\\', '/')}`)
  return { distro: match[2], linuxPath }
}

/**
 * Translate one Windows path into the Linux spelling WSL uses.
 * @param {string} value - Windows absolute path, Linux absolute path, or WSL UNC path.
 * @param {{distro?: string, mountRoot?: string}} options - distribution the path must
 *   belong to and the drive mount root (default `/mnt`).
 * @returns {string} the Linux absolute path.
 * @throws {WorkEnvironmentError} when the path cannot be addressed in WSL.
 */
export function translateWindowsPathToLinux(value, options = {}) {
  if (isLinuxAbsolutePath(value) && !value.startsWith('//')) return normalizeLinuxPath(value)
  const unc = parseWslUncPath(value)
  if (unc !== undefined) {
    const distro = options.distro
    if (distro !== undefined && distro.toLowerCase() !== unc.distro.toLowerCase()) {
      throw new WorkEnvironmentError(
        'distro-mismatch',
        `"${value}" belongs to WSL distribution "${unc.distro}", but the work environment uses "${distro}"`,
      )
    }
    return unc.linuxPath
  }
  const drive = /^([A-Za-z]):[\\/](.*)$/u.exec(value)
  if (drive !== null) {
    const mountRoot = options.mountRoot ?? DEFAULT_MOUNT_ROOT
    const rest = drive[2].replaceAll('\\', '/').replace(/^\/+/u, '')
    return normalizeLinuxPath(posix.join(mountRoot === '' ? '/' : mountRoot, drive[1].toLowerCase(), rest))
  }
  if (value.startsWith('//')) throw new WorkEnvironmentError('unsupported-unc', 'Unsupported network directory')
  if (value.startsWith('\\\\')) {
    throw new WorkEnvironmentError(
      'unsupported-unc',
      `"${value}" is a network path; only Windows drives and \\\\wsl.localhost\\<distro>\\... paths are addressable inside WSL`,
    )
  }
  throw new WorkEnvironmentError('not-absolute', `"${value}" is not an absolute path`)
}

/**
 * Resolve a model-supplied workdir against the Session's current directory.
 *
 * A Linux absolute workdir wins as written, an absolute Windows path is kept,
 * and a relative workdir is resolved with the platform that owns the session
 * directory (POSIX when the session already lives in Linux spelling).
 * @param {unknown} workdir - model-supplied workdir, possibly absent.
 * @param {string | undefined} sessionCwd - the Session's effective directory.
 * @returns {string | undefined} the directory to translate, or `undefined`.
 */
export function resolveWorkdir(workdir, sessionCwd) {
  if (typeof workdir !== 'string' || workdir.trim().length === 0) return sessionCwd
  const value = workdir.trim()
  if (isLinuxAbsolutePath(value) || isWindowsAbsolutePath(value)) return value
  if (typeof sessionCwd !== 'string' || sessionCwd.length === 0) return value
  if (isLinuxAbsolutePath(sessionCwd)) return posix.join(sessionCwd, value.replaceAll('\\', '/'))
  return win32.resolve(sessionCwd, value)
}

/**
 * Translate a resolved workdir into the `--cd` argument for one distribution.
 * @param {string | undefined} workdir - resolved workdir (Windows or Linux spelling).
 * @param {{distro: string, mountRoot?: string, fallback?: string}} options - distribution,
 *   mount root, and the fallback directory when no workdir is known.
 * @returns {string} the Linux directory.
 */
export function linuxWorkdirFor(workdir, options) {
  const candidate = typeof workdir === 'string' && workdir.length > 0 ? workdir : options.fallback
  if (typeof candidate !== 'string' || candidate.length === 0) {
    throw new WorkEnvironmentError('missing-workdir', 'the command has no working directory; open a workspace or pass workdir')
  }
  return translateWindowsPathToLinux(candidate, { distro: options.distro, mountRoot: options.mountRoot })
}
