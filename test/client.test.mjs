/**
 * In-process tests for the plugin's Client half.
 *
 * The browser bundle is written in the loader's lazy-CJS form, so this harness
 * captures its `window.__ModuleLoader__.load()` registration and evaluates the
 * factory with a faux `react`. That exercises the real bundle: the Cordis
 * plugin face, the dictionary registration, and the settings-slot registration.
 *
 * Run: node test/client.test.mjs   (Node >= 20, from the package directory)
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const BUNDLE_PATH = new URL('../lib/client.js', import.meta.url)

/** Evaluate the real bundle with a fake `window` and return its captured registration. */
async function loadBundle(overrides = {}) {
  const code = await readFile(BUNDLE_PATH, 'utf8')
  const registrations = []
  const sandbox = {
    window: { __ModuleLoader__: { load: (registration) => registrations.push(registration) } },
    console, clearTimeout, setTimeout, ...overrides,
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  return registrations
}

/** Minimal React lookalike: enough for module evaluation and element construction. */
function createReact() {
  const react = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      const merged = props === null || props === undefined ? {} : { ...props }
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      return { type, props: merged }
    },
    useState(initial) {
      return [initial, () => {}]
    },
    useRef(initial) {
      return { current: initial }
    },
    useEffect() {},
  }
  return react
}

/** Resolve the bundle factory's module requests against the faux module table. */
function makeRequire(react) {
  return (specifier) => {
    if (specifier === 'react') return react
    throw new Error(`unexpected module request: ${specifier}`)
  }
}

const registrations = await loadBundle()
assert.equal(registrations.length, 1, 'the bundle registers exactly one module row')
const registration = registrations[0]
assert.equal(registration.id, '@dsh-external/dsh-work-environment')
assert.equal(typeof registration.factory, 'function')

const plugin = registration.factory(makeRequire(createReact()))
assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'], 'the client plugin waits for slots and locale')
assert.equal(typeof plugin.apply, 'function')

// ---- apply(): dictionaries, styles, and the General row -------------------
const dictionaries = []
const injected = []
const slots = []
const effects = []
plugin.apply({
  effect(run, label) {
    effects.push({ label, dispose: run() })
  },
  locale: {
    register(namespace, values) {
      dictionaries.push({ namespace, ...values })
      return () => {}
    },
  },
  slots: {
    inject(slotName, factory) {
      injected.push({ slotName, factory })
      return () => {}
    },
    register(options, component) {
      slots.push({ options, component })
      return () => {}
    },
  },
})

assert.equal(dictionaries.length, 1)
assert.equal(dictionaries[0].namespace, 'work-environment')
assert.deepEqual(
  Object.keys(dictionaries[0].zh).sort(),
  Object.keys(dictionaries[0].en).sort(),
  'both dictionaries declare the same keys',
)
assert.ok(Object.keys(dictionaries[0].zh).length > 30, 'the dictionary covers the row and the picker copy')
assert.ok(effects.some((entry) => String(entry.label).includes('dictionaries')), 'dictionary registration is effect-scoped')
assert.ok(effects.some((entry) => String(entry.label).includes('styles')), 'stylesheet installation is effect-scoped')
for (const key of ['status.stateProblem', 'flow.wslLoading', 'flow.wslLoadFailed']) {
  assert.equal(typeof dictionaries[0].zh[key], 'string', `${key} is translated to Chinese`)
  assert.equal(typeof dictionaries[0].en[key], 'string', `${key} is translated to English`)
}

// ---- client hardening hooks in the real bundle ----------------------------
const source = await readFile(BUNDLE_PATH, 'utf8')
assert.match(source, /work-environment\/refresh',\s*\{\s*\n\s*method: 'POST',\s*\n\s*headers: \{ 'content-type': 'application\/json' \}/u,
  'the refresh POST carries a JSON content-type like every other write route')
assert.ok(source.includes("if (data && typeof data.stateProblem === 'string'"), 'the row surfaces a corrupt state-file fallback')
assert.ok(source.includes('setEnvPhase(\'error\')') && source.includes('t(\'flow.wslLoadFailed\''), 'a failed WSL environment load becomes visible')
assert.ok(source.includes('reloadEnvironment()') && source.includes('t(\'action.retry\')'), 'the chooser offers a retry for a failed environment load')
assert.ok(source.includes('token !== requestSequence.current'), 'stale directory listings are ignored')
assert.ok(source.includes('ref: panelRef') && source.includes('tabIndex: -1'), 'the dialog panel receives focus')
assert.ok(source.includes("if (event.key !== 'Tab') return") && source.includes('panel.querySelectorAll('), 'Tab stays inside the dialog')
assert.ok(source.includes('previous.focus()'), 'closing the dialog restores focus to its opener')
console.log('ok - refresh, state-problem notice, WSL-load retry, request cancellation, and the focus trap are present')

// ---- Settings → General row ------------------------------------------------
const rowInjection = injected.find((entry) => entry.slotName === 'settings.general.item')
assert.ok(rowInjection !== undefined, 'the row registers into Settings → General')
rowInjection.factory()
const rowSlot = slots.find((entry) => entry.options.name === 'settings.general.item')
assert.equal(rowSlot.options.id, 'work-environment')
assert.equal(rowSlot.options.order, 14)
assert.equal(rowSlot.options.locale, 'work-environment')
assert.equal(typeof rowSlot.component, 'function')

// ---- workspace directory-flow holes --------------------------------------
const heroInjection = injected.find((entry) => entry.slotName === 'conversation.hero.workspace.directoryFlow')
assert.ok(heroInjection !== undefined, 'the WSL chooser waits for the Hero directory-flow hole')
heroInjection.factory()
const sidebarInjection = injected.find((entry) => entry.slotName === 'sidebar.workspaces.directoryFlow')
assert.ok(sidebarInjection !== undefined, 'the WSL chooser also covers the sidebar Add workspace flow')
sidebarInjection.factory()
const pickerInjection = injected.find((entry) => entry.slotName === 'workspace.picker.directoryFlow')
assert.ok(pickerInjection !== undefined, 'the WSL chooser also covers the 0.2.2 workspace-picker factory hole')
pickerInjection.factory()
assert.ok(
  injected.filter((entry) => entry.slotName.endsWith('directoryFlow')).length === 4,
  'each directory-flow hole is injected independently (a missing hole cannot block the others)',
)
const heroFlow = slots.find((entry) => entry.options.name === 'conversation.hero.workspace.directoryFlow')
const sidebarFlow = slots.find((entry) => entry.options.name === 'sidebar.workspaces.directoryFlow')
const pickerFlow = slots.find((entry) => entry.options.name === 'workspace.picker.directoryFlow')
assert.ok(heroFlow !== undefined, 'the Hero flow occupant registers')
assert.ok(sidebarFlow !== undefined, 'the sidebar flow occupant registers')
assert.ok(pickerFlow !== undefined, 'the workspace-picker flow occupant registers')
for (const flow of [heroFlow, sidebarFlow, pickerFlow]) {
  assert.equal(flow.options.priority, -1000, 'the occupant shadows the shipped native/browse choosers at a lower priority')
}
assert.equal(typeof heroFlow.component, 'function')
assert.equal(heroFlow.component, sidebarFlow.component, 'all holes share one chooser component')
assert.equal(heroFlow.component, pickerFlow.component)
const injectedFace = heroFlow.options.inject()
assert.equal(typeof injectedFace.pickLocal, 'function', 'the chooser can still open the native local picker')
assert.equal(typeof injectedFace.loadEnvironment, 'function', 'the chooser reads WSL availability from the Host')
assert.equal(typeof injectedFace.listWsl, 'function', 'the chooser browses WSL directories through the Host')

// ---- the row renders from its own copy and defers state to the Host --------
function childrenOf(element) {
  const children = element.props.children
  if (children === undefined || children === null) return []
  return Array.isArray(children) ? children : [children]
}
const t = (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`)
const loading = rowSlot.component({ t })
assert.equal(loading.props.className, 'dshw-group')
assert.equal(childrenOf(loading)[0].props.children, 'row.title', 'the row title is localized')
assert.ok(
  childrenOf(loading).some((child) => child.props && child.props.className === 'dshw-muted' && String(child.props.children).includes('status.loading')),
  'the initial state says it is detecting WSL',
)

console.log('ok - bundle registers a Cordis plugin with General-row + locale wiring')
console.log('ok - the local/WSL chooser occupies all four workspace directory-flow holes')
console.log('ok - the row renders its own localized title and loading state')
// A restored conversation can mount before its host session is attached.
{
  const pending = []
  let calls = 0
  const [mod] = await loadBundle({
    setTimeout(fn) { pending.push(fn) },
    fetch: async () => ({ok: ++calls > 1, json: async () => calls === 1
      ? {ok:false,code:'inactive',message:'Session unavailable'}
      : {ok:true,environment:{mode:'local',source:'settings'},distros:['Ubuntu']}})
  })
  let result, dock
  const react = createReact()
  react.useEffect = fn => fn()
  react.useState = () => [null, value => {result=value}]
  mod.factory(makeRequire(react)).apply({
    effect(){}, slots:{
      inject(name,fn){if(name==='conversation.composer.dock')fn()},
      register(options,component){dock=component}
    }
  })
  dock({workSessionId:'restored',t:key=>key})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(pending.length,1)
  pending.shift()()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(result.environment.mode,'local')
  assert.equal(result.id,'restored')
  console.log('ok - session chooser retries while a conversation is attaching')
}
console.log('\nclient: all checks passed')
