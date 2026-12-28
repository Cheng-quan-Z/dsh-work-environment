/**
 * Unit tests for the pure Windows ↔ WSL path translation helpers.
 *
 * Run: node test/paths.test.mjs   (Node >= 20, from the package directory)
 */

import assert from 'node:assert/strict'

import {
  linuxToUncPath,
  linuxWorkdirFor,
  isValidDistroName,
  normalizeDistroName,
  normalizeLinuxPath,
  parseWslUncPath,
  resolveWorkdir,
  translateWindowsPathToLinux,
  WorkEnvironmentError,
} from '../lib/paths.js'

/** Assert one thrown WorkEnvironmentError carries the expected code. */
function assertCode(fn, code, label) {
  assert.throws(fn, (error) => error instanceof WorkEnvironmentError && error.code === code, label)
  console.log(`ok - ${label}`)
}

// ---- Linux path normalization ---------------------------------------------
assert.equal(normalizeLinuxPath('/home/me/../me/proj'), '/home/me/proj', 'dot segments collapse')
assert.equal(normalizeLinuxPath('/home/me/proj/'), '/home/me/proj', 'trailing slash is dropped')
assert.equal(normalizeLinuxPath('/'), '/', 'the root stays the root')
assertCode(() => normalizeLinuxPath('home/me'), 'invalid-path', 'a relative Linux path is rejected')
assertCode(() => normalizeLinuxPath('/home/me\nrm -rf'), 'invalid-path', 'a multiline path is rejected')
assertCode(() => normalizeLinuxPath(''), 'invalid-path', 'an empty path is rejected')
console.log('ok - Linux paths normalize and validate')

// ---- Windows drive paths ---------------------------------------------------
assert.equal(translateWindowsPathToLinux('C:\\Users\\me\\proj'), '/mnt/c/Users/me/proj', 'drive path maps under /mnt')
assert.equal(translateWindowsPathToLinux('c:/users/me'), '/mnt/c/users/me', 'drive spelling is case/separator tolerant')
assert.equal(translateWindowsPathToLinux('D:\\work\\'), '/mnt/d/work', 'other drives map too')
assert.equal(
  translateWindowsPathToLinux('C:\\project with spaces\\a'),
  '/mnt/c/project with spaces/a',
  'spaces survive translation',
)
assert.equal(
  translateWindowsPathToLinux('C:\\Users\\me', { mountRoot: '/windows' }),
  '/windows/c/Users/me',
  'a custom automount root is honored',
)
assertCode(() => translateWindowsPathToLinux('\\\\server\\share\\x'), 'unsupported-unc', 'a non-WSL UNC path is refused')
assertCode(() => translateWindowsPathToLinux('relative\\x'), 'not-absolute', 'a non-absolute path is refused')
console.log('ok - Windows drive paths translate to /mnt/<drive>')

// ---- WSL UNC paths ---------------------------------------------------------
assert.deepEqual(parseWslUncPath('\\\\wsl.localhost\\Ubuntu\\home\\me\\proj'), { distro: 'Ubuntu', linuxPath: '/home/me/proj' })
assert.deepEqual(parseWslUncPath('\\\\wsl$\\Ubuntu-24.04\\home\\me'), { distro: 'Ubuntu-24.04', linuxPath: '/home/me' })
assert.deepEqual(parseWslUncPath('\\\\wsl.localhost\\Ubuntu'), { distro: 'Ubuntu', linuxPath: '/' }, 'the distribution root maps to /')
assert.deepEqual(parseWslUncPath('\\\\?\\UNC\\wsl.localhost\\Ubuntu\\home\\me'), { distro: 'Ubuntu', linuxPath: '/home/me' }, 'extended-length UNC is accepted')
assert.equal(parseWslUncPath('C:\\Users\\me'), undefined, 'a drive path is not a WSL UNC path')
assert.equal(parseWslUncPath('\\\\server\\share\\x'), undefined, 'another server share is not a WSL UNC path')

assert.equal(translateWindowsPathToLinux('\\\\wsl.localhost\\Ubuntu\\home\\me'), '/home/me', 'a WSL UNC path maps to its Linux path')
assert.equal(translateWindowsPathToLinux('\\\\wsl.localhost\\Ubuntu\\home\\me', { distro: 'Ubuntu' }), '/home/me')
assertCode(
  () => translateWindowsPathToLinux('\\\\wsl.localhost\\Ubuntu\\home\\me', { distro: 'Debian' }),
  'distro-mismatch',
  'a path owned by another distribution is refused',
)
assert.equal(linuxToUncPath('Ubuntu', '/home/me/proj'), '\\\\wsl.localhost\\Ubuntu\\home\\me\\proj')
assert.equal(linuxToUncPath('Ubuntu-24.04', '/'), '\\\\wsl.localhost\\Ubuntu-24.04', 'the root round-trips')
assert.equal(parseWslUncPath(linuxToUncPath('Ubuntu', '/home/me')).linuxPath, '/home/me', 'UNC spellings round-trip')
for (const name of ['Ubuntu', 'Ubuntu-24.04', 'docker-desktop', 'openSUSE_Tumbleweed']) {
  assert.equal(isValidDistroName(name), true, `${name} is a safe distribution name`)
  assert.equal(normalizeDistroName(`  ${name}  `), name)
}
assertCode(() => normalizeDistroName(''), 'missing-distro', 'an empty distribution name is rejected')
assertCode(() => normalizeDistroName('Ubuntu\\..\\evil'), 'invalid-distro', 'a UNC component escape is rejected')
assertCode(() => normalizeDistroName('../Ubuntu'), 'invalid-distro', 'a relative distribution name is rejected')
assertCode(() => normalizeDistroName('Ubuntu/x'), 'invalid-distro', 'a distribution name with a separator is rejected')
assertCode(() => normalizeDistroName('Ubuntu\nrm -rf /'), 'invalid-distro', 'a multiline distribution name is rejected')
assertCode(() => linuxToUncPath('..\\evil', '/home'), 'invalid-distro', 'UNC spelling refuses an unsafe distribution')
console.log('ok - WSL UNC paths map to Linux paths and back')

// ---- Workdir resolution ----------------------------------------------------
assert.equal(resolveWorkdir(undefined, 'C:\\work'), 'C:\\work', 'an omitted workdir uses the session directory')
assert.equal(resolveWorkdir('sub', 'C:\\work'), 'C:\\work\\sub', 'a relative workdir resolves with win32 rules')
assert.equal(resolveWorkdir('/tmp/x', 'C:\\work'), '/tmp/x', 'a Linux absolute workdir is kept as written')
assert.equal(resolveWorkdir('\\\\wsl.localhost\\Ubuntu\\home', 'C:\\work'), '\\\\wsl.localhost\\Ubuntu\\home', 'an absolute UNC workdir is kept')
assert.equal(resolveWorkdir('sub', '/home/me'), '/home/me/sub', 'a relative workdir resolves with POSIX rules over a Linux session directory')

assert.equal(
  linuxWorkdirFor('C:\\work\\proj', { distro: 'Ubuntu', fallback: '/home/me' }),
  '/mnt/c/work/proj',
  'a Windows session directory becomes its Linux spelling',
)
assert.equal(
  linuxWorkdirFor('\\\\wsl.localhost\\Ubuntu\\home\\me', { distro: 'Ubuntu', fallback: '/home/me' }),
  '/home/me',
  'a WSL workspace becomes its Linux spelling',
)
assert.equal(linuxWorkdirFor(undefined, { distro: 'Ubuntu', fallback: '/home/me' }), '/home/me', 'the fallback directory applies')
assertCode(
  () => linuxWorkdirFor(undefined, { distro: 'Ubuntu' }),
  'missing-workdir',
  'a command without any directory is refused',
)

console.log('\npaths: all checks passed')
