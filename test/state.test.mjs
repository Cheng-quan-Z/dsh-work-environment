/**
 * Unit tests for the durable state document and request validation.
 *
 * Run: node test/state.test.mjs   (Node >= 20, from the package directory)
 */

import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  defaultState,
  normalizeApplyRequest,
  parseState,
  readOwnedWorkspaces,
  readStateFile,
  STATE_VERSION,
  writeOwnedWorkspaces,
  writeStateFile,
} from '../lib/state.js'
import { WorkEnvironmentError } from '../lib/paths.js'

/** Assert one validation error carries the expected code. */
function assertCode(fn, code, label) {
  assert.throws(fn, (error) => error instanceof WorkEnvironmentError && error.code === code, label)
  console.log(`ok - ${label}`)
}

const win32 = { platform: 'win32', distros: ['Ubuntu', 'Ubuntu-24.04'] }

// ---- defaults and parsing --------------------------------------------------
assert.deepEqual(defaultState(), { version: STATE_VERSION, mode: 'local', distro: null, linuxPath: null, updatedAt: null })
assert.equal(parseState({ version: 1, mode: 'local' }).mode, 'local')
assert.equal(parseState({ version: 1, mode: 'wsl', distro: 'Ubuntu', linuxPath: '/home/me' }).linuxPath, '/home/me')
assert.equal(parseState({ version: 1, mode: 'wsl', distro: 'Ubuntu', linuxPath: '/home/me/../me/x' }).linuxPath, '/home/me/x')
assert.equal(parseState({ version: 9, mode: 'local' }), undefined, 'an unknown schema version is rejected')
assert.equal(parseState({ version: 1, mode: 'wsl', distro: '', linuxPath: '/home' }), undefined, 'an empty distro is rejected')
assert.equal(parseState({ version: 1, mode: 'wsl', distro: '..\\evil', linuxPath: '/home' }), undefined, 'an unsafe distro is rejected')
assert.equal(parseState({ version: 1, mode: 'wsl', distro: 'Ubuntu', linuxPath: 'home' }), undefined, 'a relative path is rejected')
console.log('ok - persisted documents parse defensively')

// ---- request normalization -------------------------------------------------
assert.equal(normalizeApplyRequest({ mode: 'local' }, win32).mode, 'local')
const wsl = normalizeApplyRequest({ mode: 'wsl', distro: 'ubuntu', linuxPath: '/home/me/proj/' }, win32)
assert.equal(wsl.mode, 'wsl')
assert.equal(wsl.distro, 'Ubuntu', 'a case-insensitive distribution name canonicalizes')
assert.equal(wsl.linuxPath, '/home/me/proj')
assert.ok(typeof wsl.updatedAt === 'string' && wsl.updatedAt.length > 0, 'the next state carries a timestamp')
const typo = normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu-X', linuxPath: '/home/me' }, { platform: 'win32', distros: [] })
assert.equal(typo.distro, 'Ubuntu-X', 'an unprobed distribution name is accepted as typed')
assertCode(
  () => normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu\\..\\evil', linuxPath: '/home/me' }, { platform: 'win32', distros: [] }),
  'invalid-distro',
  'an unprobed distribution name must still be a safe single component',
)

assertCode(() => normalizeApplyRequest(null, win32), 'bad-request', 'a non-object body is rejected')
assertCode(() => normalizeApplyRequest({ mode: 'wsl' }, win32), 'missing-distro', 'a WSL request without a distribution is rejected')
assertCode(() => normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu' }, win32), 'missing-path', 'a WSL request without a directory is rejected')
assertCode(
  () => normalizeApplyRequest({ mode: 'wsl', distro: 'Nope', linuxPath: '/home/me' }, win32),
  'unknown-distro',
  'an uninstalled distribution is rejected when the probe knows the list',
)
assertCode(
  () => normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu', linuxPath: '/' }, { platform: 'linux', distros: [] }),
  'unsupported-platform',
  'WSL is refused off Windows',
)
assertCode(() => normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu', linuxPath: 'relative' }, win32), 'invalid-path', 'a relative directory is rejected')
console.log('ok - apply requests validate before anything changes')

// ---- durable round trip ----------------------------------------------------
const home = await mkdtemp(join(tmpdir(), 'dsh-work-environment-test-'))
try {
  const statePath = join(home, 'work-environment.json')
  const missing = await readStateFile(statePath)
  assert.equal(missing.state.mode, 'local', 'a missing document falls back to the local computer')
  assert.equal(missing.problem, undefined)

  const state = normalizeApplyRequest({ mode: 'wsl', distro: 'Ubuntu', linuxPath: '/home/me/proj' }, win32)
  await writeStateFile(statePath, state)
  const text = await readFile(statePath, 'utf8')
  assert.ok(text.includes('"mode": "wsl"'), 'the document is human-readable JSON')
  const loaded = await readStateFile(statePath)
  assert.deepEqual(loaded.state, state, 'the document round-trips')
  const leftovers = (await readdir(home)).filter((name) => name.endsWith('.tmp'))
  assert.deepEqual(leftovers, [], 'the atomic write leaves no temporary file behind')

  const ownedPath = join(home, 'work-environment.workspaces.json')
  assert.deepEqual(await readOwnedWorkspaces(ownedPath), [], 'a missing ownership file means nothing is owned')
  const firstOwned = [{ id: 'ws-1', path: '\\\\wsl.localhost\\Ubuntu\\tmp' }]
  await writeOwnedWorkspaces(ownedPath, firstOwned)
  assert.deepEqual(await readOwnedWorkspaces(ownedPath), firstOwned, 'ownership survives a new process reading it')
  const secondOwned = [...firstOwned, { id: 'ws-2', path: '\\\\wsl.localhost\\Ubuntu\\home' }]
  await writeOwnedWorkspaces(ownedPath, secondOwned)
  assert.deepEqual(await readOwnedWorkspaces(ownedPath), secondOwned, 'an existing ownership file is atomically replaced')
  await writeFile(ownedPath, '{"version":1,"owned":"broken"}', 'utf8')
  assert.deepEqual(await readOwnedWorkspaces(ownedPath), [], 'a malformed ownership file degrades to empty')

  await writeFile(statePath, '{not json', 'utf8')
  const corrupt = await readStateFile(statePath)
  assert.equal(corrupt.state.mode, 'local', 'corrupt JSON falls back to the local computer')
  assert.ok(corrupt.problem.includes('JSON'), 'the problem is reported')

  await writeFile(statePath, JSON.stringify({ version: 1, mode: 'wsl' }), 'utf8')
  const unsupported = await readStateFile(statePath)
  assert.equal(unsupported.state.mode, 'local', 'an unsupported shape falls back to the local computer')
  assert.ok(unsupported.problem.includes('shape'), 'the problem is reported')
} finally {
  await rm(home, { recursive: true, force: true })
}
console.log('ok - the state document persists, round-trips, and degrades safely')

console.log('\nstate: all checks passed')
