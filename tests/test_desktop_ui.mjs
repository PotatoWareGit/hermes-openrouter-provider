/**
 * Render and drive the REAL desktop/plugin.js in jsdom.
 *
 * The plugin's only importable dependency, `@hermes/plugin-sdk`, is swapped for
 * ./sdk-stub.mjs (same named exports, plain DOM) so the component tree, the
 * jsx() shapes, the effect wiring and every request body the UI sends can be
 * asserted without the Electron app. It catches the things a lint pass cannot:
 * identifiers used in jsx() but never imported, unstable props in useEffect
 * deps, and payload drift between the UI and the backend.
 *
 *   cd tests && npm install && node test_desktop_ui.mjs
 *
 * Nothing here touches the real config: the backend is faked.
 */

import { JSDOM } from 'jsdom'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = path.resolve(HERE, '..')
const PLUGIN = path.join(REPO, 'desktop', 'plugin.js')

if (!fs.existsSync(path.join(HERE, 'node_modules'))) {
  console.error('Run `npm install` in tests/ first (needs jsdom, react, @testing-library/react).')
  process.exit(2)
}

// -- jsdom ------------------------------------------------------------------
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.HTMLInputElement = dom.window.HTMLInputElement
globalThis.Element = dom.window.Element
globalThis.Event = dom.window.Event
globalThis.MouseEvent = dom.window.MouseEvent
globalThis.KeyboardEvent = dom.window.KeyboardEvent
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0)

const React = (await import('react')).default
const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react')
const { registry } = await import('./registry.mjs')

// -- fake backend ------------------------------------------------------------

const FLAT = { sort: 'price' }
const PINS = { 'openai/gpt-6-astra': { only: ['openai'], sort: 'throughput' } }
const MODELS = [
  { id: 'anthropic/claude-fable-5.2', name: 'Anthropic: Claude Fable 5.2' },
  { id: 'openai/gpt-6-astra', name: 'OpenAI: GPT-6 Astra' }
]
const PROVIDERS = [
  { slug: 'google-vertex', name: 'Google', context_length: 1000000, min_prompt_price: 0.000008, min_cache_price: 0.0000002, min_completion_price: 0.00004, uptime_last_30m: 99, throughput_last_30m: 142.5, trains: false, retains: false, zdr: true, quantizations: [], service_tiers: [], endpoint_count: 1, endpoints: [{}] },
  { slug: 'amazon-bedrock', name: 'Amazon Bedrock', context_length: 500000, min_prompt_price: 0.00001, min_cache_price: 0.0000001, min_completion_price: 0.000005, uptime_last_30m: 100, throughput_last_30m: 66.0, trains: false, retains: true, zdr: false, quantizations: ['fp8'], service_tiers: [], endpoint_count: 2, endpoints: [{}, {}] },
  { slug: 'anthropic', name: 'Anthropic', context_length: 2000000, min_prompt_price: 0.00002, min_cache_price: 0.0000004, min_completion_price: 0.0001, uptime_last_30m: 0, throughput_last_30m: null, trains: true, retains: true, zdr: false, quantizations: ['fp4', 'fp8'], service_tiers: ['priority'], endpoint_count: 1, endpoints: [{}] }
]
// Per-model provider overrides for the stale-pin scenario (section 5.5).
const PROVIDERS_BY_MODEL = {}

let SERVED_VERSION = '1.3.0'
const calls = []
const snapshot = () => ({
  ok: true,
  flat: { ...FLAT },
  models: JSON.parse(JSON.stringify(PINS)),
  sorts: ['price', 'throughput', 'latency'],
  config_path: '/tmp/config.yaml'
})

const rest = async (url, opts = {}) => {
  const method = opts.method || 'GET'
  calls.push({ method, url, body: opts.body })
  const query = (key) => decodeURIComponent(new URLSearchParams(url.split('?')[1]).get(key))
  if (url === '/health') return { ok: true, plugin: 'openrouter-provider-picker', version: SERVED_VERSION }
  if (url === '/state') return snapshot()
  if (url.startsWith('/models')) return { ok: true, total: MODELS.length, models: MODELS }
  if (url.startsWith('/providers')) {
    const model = query('model')
    return { ok: true, model, entry: PINS[model] || {}, providers: PROVIDERS_BY_MODEL[model] || PROVIDERS }
  }
  if (url.startsWith('/routing') && method === 'PUT') {
    if (opts.body?.entry && Object.keys(opts.body.entry).length) PINS[opts.body.model] = opts.body.entry
    else delete PINS[opts.body?.model]
    return { ok: true, ...snapshot() }
  }
  if (url.startsWith('/routing') && method === 'DELETE') {
    delete PINS[query('model')]
    return { ok: true, ...snapshot() }
  }
  if (url === '/flat' && method === 'PUT') {
    for (const key of Object.keys(FLAT)) delete FLAT[key]
    Object.assign(FLAT, opts.body.flat)
    return { ok: true, ...snapshot() }
  }
  if (url === '/refresh') return { ok: true }
  throw new Error(`harness: unexpected request ${method} ${url}`)
}

// -- load the real plugin ----------------------------------------------------

const source = fs.readFileSync(PLUGIN, 'utf8')
const rewritten = source.replace("from '@hermes/plugin-sdk'", `from '${pathToFileURL(path.join(HERE, 'sdk-stub.mjs')).href}'`)
if (rewritten === source) throw new Error("plugin.js no longer imports '@hermes/plugin-sdk' — update the harness rewrite")
const moduleFile = path.join(HERE, 'plugin.under-test.mjs')
fs.writeFileSync(moduleFile, rewritten)

const plugin = (await import(pathToFileURL(moduleFile).href)).default

const registrations = []
let settingsPage = null
const ctx = {
  rest,
  i18n: { register: (bundles) => Object.assign(registry.bundles, bundles) },
  onDispose: () => {},
  os: { revealPath: () => {} },
  register: (contribution) => registrations.push(contribution),
  registerSettingsPage: (page) => {
    settingsPage = page
  }
}

const results = []
const check = (label, condition, extra = '') => {
  results.push([label, Boolean(condition), extra])
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${extra && !condition ? `  -> ${extra}` : ''}`)
}

// -- 1. registration ---------------------------------------------------------
plugin.register(ctx)
check('exports the expected id', plugin.id === 'openrouter-provider-picker', plugin.id)
check('registered a Settings ▸ Plugins page', Boolean(settingsPage))
check('settings page titled "Provider Routing"', settingsPage?.title === 'Provider Routing', settingsPage?.title)
check('registered exactly one status-bar chip', registrations.length === 1 && registrations[0].area === 'statusBar.right',
  JSON.stringify(registrations.map((r) => r.area)))
check('registered English strings', Object.keys(registry.bundles.en || {}).length > 20,
  String(Object.keys(registry.bundles.en || {}).length))

// -- 2. render the settings page (the real registered render fn) -------------
const view = render(React.createElement(settingsPage.render))
await waitFor(() => {
  if (!view.container.textContent.includes('Defaults for every model')) throw new Error('page body not painted yet')
})
const text = () => view.container.textContent
check('rendered the page title', text().includes('Provider Routing'))
check('no stale-backend warning when versions agree', !text().includes('Restart Hermes'))
check('rendered the defaults section', text().includes('Defaults for every model'))
check('rendered the live config path', text().includes('/tmp/config.yaml'))

// -- 3. flat defaults form ---------------------------------------------------
const selects = () => Array.from(view.container.querySelectorAll('select'))
check('defaults card renders its two selects', selects().length >= 2, String(selects().length))
fireEvent.change(selects()[0], { target: { value: 'throughput' } })
fireEvent.change(selects()[1], { target: { value: 'deny' } })

const switches = Array.from(view.container.querySelectorAll('[role="switch"]'))
check('require_parameters switch rendered', switches.length === 1, String(switches.length))
fireEvent.click(switches[0])

const saveDefaults = Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === 'Save defaults')
check('Save defaults button present', Boolean(saveDefaults))
fireEvent.click(saveDefaults)
await waitFor(() => {
  if (!calls.some((c) => c.method === 'PUT' && c.url === '/flat')) throw new Error('no PUT /flat yet')
})
const flatCall = calls.find((c) => c.method === 'PUT' && c.url === '/flat')
check('Save defaults PUT exactly the edited flat routing',
  JSON.stringify(flatCall.body) === JSON.stringify({ flat: { sort: 'throughput', data_collection: 'deny', require_parameters: true } }),
  JSON.stringify(flatCall.body))

// -- 4. model search + provider selection -----------------------------------
const search = view.container.querySelector('input')
check('model search field rendered', Boolean(search))
fireEvent.change(search, { target: { value: 'claude' } })
await waitFor(() => {
  if (!text().includes('anthropic/claude-fable-5.2')) throw new Error('model results not shown')
})
check('search listed matching models', text().includes('anthropic/claude-fable-5.2') && text().includes('openai/gpt-6-astra'))
check('search hit the catalog endpoint', calls.some((c) => c.url.startsWith('/models?q=claude')))

const modelRow = Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes('anthropic/claude-fable-5.2'))
fireEvent.click(modelRow)
await waitFor(() => {
  if (!text().includes('Providers serving this model')) throw new Error('editor not open')
})
check('opened the provider editor for the picked model', text().includes('Providers serving this model'))
check('fetched providers for that model', calls.some((c) => c.url.includes('/providers?model=anthropic%2Fclaude-fable-5.2')))
await waitFor(() => {
  if (!text().includes('Google')) throw new Error('provider rows not painted')
})
check('listed upstream providers', ['Google', 'Amazon Bedrock', 'Anthropic'].every((n) => text().includes(n)))
check('showed the routing slug badge', text().includes('google-vertex'))
check('rendered the price table headers', ['Provider', 'In $/M', 'Cache $/M', 'Out $/M', 'T/s', 'Uptime'].every((h) => text().includes(h)))
check('showed the input price per million tokens', text().includes('$8.00'), text().match(/In \$\/M[\s\S]{0,40}/)?.[0] || 'none')
check('showed the output price per million tokens', text().includes('$40.00'), text().match(/Out \$\/M[\s\S]{0,40}/)?.[0] || 'none')
check('showed the cache-read price per million tokens', text().includes('$0.200'), text().match(/Cache \$\/M[\s\S]{0,40}/)?.[0] || 'none')
check('showed throughput when OpenRouter reports it', text().includes('143'), text().match(/T\/s[\s\S]{0,40}/)?.[0] || 'none')
check('showed uptime and quantization', text().includes('100%') && text().includes('fp4, fp8'))

const providerRow = Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes('google-vertex'))
fireEvent.click(providerRow)
await waitFor(() => {
  if (!Array.from(view.container.querySelectorAll('.orpp-mark')).some((m) => m.getAttribute('data-on') === 'true')) {
    throw new Error('no mark toggled')
  }
})
check('clicking a provider checks its mark',
  Array.from(view.container.querySelectorAll('.orpp-mark')).filter((m) => m.getAttribute('data-on') === 'true').length === 1)

// -- 3.5 provider table: search, sort, filters -------------------------------
const rows = () => Array.from(view.container.querySelectorAll('.orpp-tr'))
const firstRow = () => rows()[0]?.textContent || ''
const providerSort = () => selects().find((s) => Array.from(s.options).some((o) => o.value === 'uptime'))
const chipButton = (label) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === label)

check('provider sort control rendered', Boolean(providerSort()))
check('rows default to cheapest input price first', firstRow().includes('google-vertex'), firstRow())
check('count line reports the visible slice', text().includes('3 of 3 providers'),
  text().match(/\d+ of \d+ providers/)?.[0] || 'none')

fireEvent.change(providerSort(), { target: { value: 'name' } })
check('sorting by provider name reorders the table', firstRow().includes('Amazon Bedrock'), firstRow())
fireEvent.change(providerSort(), { target: { value: 'uptime' } })
check('sorting by uptime puts the healthiest first', firstRow().includes('amazon-bedrock'), firstRow())
fireEvent.change(providerSort(), { target: { value: 'priceOut' } })
check('sorting by output price reorders the table', firstRow().includes('amazon-bedrock'), firstRow())
fireEvent.change(providerSort(), { target: { value: 'cache' } })
check('sorting by cache price reorders the table', firstRow().includes('amazon-bedrock'), firstRow())

const header = (label) => Array.from(view.container.querySelectorAll('.orpp-th')).find((b) => b.textContent.startsWith(label))
check('column headers are sort controls', Array.from(view.container.querySelectorAll('.orpp-th')).length >= 5,
  String(view.container.querySelectorAll('.orpp-th').length))
fireEvent.click(header('Context'))
check('clicking the Context header sorts by context', firstRow().includes('anthropic'), firstRow())
fireEvent.click(header('Cache $/M'))
check('clicking the Cache $/M header sorts by cache price', firstRow().includes('amazon-bedrock'), firstRow())
fireEvent.click(header('Cache $/M'))
check('clicking Cache $/M again reverses to most expensive', firstRow().includes('anthropic'), firstRow())
fireEvent.click(header('Out $/M'))
check('clicking the Out $/M header sorts by output price', firstRow().includes('amazon-bedrock'), firstRow())
fireEvent.click(header('Out $/M'))
check('clicking Out $/M again reverses the order', firstRow().includes('anthropic'), firstRow())
fireEvent.click(header('In $/M'))
check('clicking the In $/M header sorts by input price', firstRow().includes('google-vertex'), firstRow())
check('the active column carries an ascending arrow', header('In $/M').textContent.includes('▴'), header('In $/M').textContent)
check('the active column is marked', header('In $/M').getAttribute('data-active') === 'true')
fireEvent.click(header('In $/M'))
check('a second click flips In $/M to descending', firstRow().includes('anthropic'), firstRow())
check('the arrow flips with the direction', header('In $/M').textContent.includes('▾'), header('In $/M').textContent)
fireEvent.click(header('In $/M'))
check('a third click returns to ascending', firstRow().includes('google-vertex'), firstRow())
fireEvent.click(header('Context'))
check('Context opens descending (largest first)', firstRow().includes('anthropic'), firstRow())
fireEvent.click(header('Context'))
check('Context flips to smallest first', firstRow().includes('amazon-bedrock'), firstRow())
fireEvent.click(header('T/s'))
check('throughput opens fastest first', firstRow().includes('google-vertex'), firstRow())
fireEvent.click(header('T/s'))
check('throughput flips to slowest first', firstRow().includes('amazon-bedrock'), firstRow())
check('missing throughput still sorts last in both directions',
  rows().at(-1)?.textContent.includes('Anthropic'), rows().at(-1)?.textContent.slice(0, 40))
fireEvent.change(providerSort(), { target: { value: 'price' } })

const filter = Array.from(view.container.querySelectorAll('input'))
  .find((input) => (input.getAttribute('aria-label') || '').includes('Filter'))
check('provider filter field rendered', Boolean(filter))
fireEvent.change(filter, { target: { value: 'anth' } })
check('filter narrows to the matching provider', rows().length === 1 && rows()[0].textContent.includes('Anthropic'), String(rows().length))
fireEvent.change(filter, { target: { value: 'zzz' } })
check('a filter with no hits says so', text().includes('No providers match these filters.'))
fireEvent.change(filter, { target: { value: '' } })

fireEvent.click(chipButton('Hide 0% uptime'))
check('hide-0%-uptime drops the dead provider',
  rows().length === 2 && !rows().some((r) => r.textContent.includes('Anthropic')), String(rows().length))
fireEvent.click(chipButton('Hide 0% uptime'))

fireEvent.click(chipButton('Pinned only'))
check('pinned-only shows just the ticked provider',
  rows().length === 1 && rows()[0].textContent.includes('google-vertex'), String(rows().length))
fireEvent.click(chipButton('Pinned only'))
check('unfiltered again shows every provider', rows().length === 3, String(rows().length))

const pickerSelect = (optionValue) => selects().find((s) => Array.from(s.options).some((o) => o.value === optionValue))
const retentionSelect = () => pickerSelect('no_training')
const quantSelect = () => pickerSelect('fp4')
check('retention filter rendered', Boolean(retentionSelect()))
check('quantization filter rendered', Boolean(quantSelect()))

fireEvent.change(retentionSelect(), { target: { value: 'no_training' } })
check('no-training filter hides the provider that trains', rows().length === 2 && !rows().some((r) => r.textContent.includes('Anthropic')),
  rows().map((r) => r.textContent.slice(0, 30)).join(' | '))
fireEvent.change(retentionSelect(), { target: { value: 'no_retention' } })
check('no-retention filter also hides the provider that keeps prompts', rows().length === 1 && rows()[0].textContent.includes('google-vertex'),
  String(rows().length))
fireEvent.change(retentionSelect(), { target: { value: 'zdr' } })
check('zero-retention filter keeps only ZDR providers', rows().length === 1 && rows()[0].textContent.includes('google-vertex'), String(rows().length))
fireEvent.change(retentionSelect(), { target: { value: 'any' } })
check('clearing the retention filter restores every provider', rows().length === 3, String(rows().length))
check('a provider that trains is badged', rows().some((r) => r.textContent.includes('trains')), rows().map((r) => r.textContent.slice(0, 40)).join(' | '))
check('a provider that retains prompts is badged', rows().some((r) => r.textContent.includes('retains')), 'ok')

fireEvent.change(quantSelect(), { target: { value: 'fp8' } })
check('fp8 filter keeps only fp8 providers', rows().length === 2 && !rows().some((r) => r.textContent.includes('Google')),
  rows().map((r) => r.textContent.slice(0, 24)).join(' | '))
fireEvent.change(quantSelect(), { target: { value: 'fp4' } })
check('fp4 filter narrows to the one fp4 provider', rows().length === 1 && rows()[0].textContent.includes('Anthropic'), String(rows().length))
fireEvent.change(quantSelect(), { target: { value: 'unknown' } })
check('unknown-quantization filter matches providers with no quant listed', rows().length === 1 && rows()[0].textContent.includes('Google'),
  String(rows().length))
fireEvent.change(quantSelect(), { target: { value: 'any' } })
check('clearing the quantization filter restores every provider', rows().length === 3, String(rows().length))

fireEvent.change(selects()[selects().length - 1], { target: { value: 'latency' } })

fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === 'Save pin'))
await waitFor(() => {
  if (!calls.some((c) => c.method === 'PUT' && c.url === '/routing')) throw new Error('no PUT /routing yet')
})
const pinCall = calls.find((c) => c.method === 'PUT' && c.url === '/routing')
check('Save pin PUT the whitelist + per-model sort override',
  JSON.stringify(pinCall.body) === JSON.stringify({ model: 'anthropic/claude-fable-5.2', entry: { only: ['google-vertex'], sort: 'latency' } }),
  JSON.stringify(pinCall.body))

// -- 5. blacklist mode + pinned list ---------------------------------------
fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === 'Ignore these'))
check('switched to blacklist mode', view.container.querySelector('[data-segmented]')?.getAttribute('data-segmented') === 'ignore')

await waitFor(() => {
  if (!text().includes('pinned')) throw new Error('pinned count not shown')
})
check('pinned list counts both pins (fixture + the one just saved)', text().includes('2 pinned'),
  text().match(/\d+ pinned/)?.[0] || 'none')
check('pinned list renders the pre-existing pin and its summary',
  text().includes('openai/gpt-6-astra') && text().includes('only: openai'))

const removeButton = Array.from(view.container.querySelectorAll('button'))
  .find((b) => b.getAttribute('aria-label')?.startsWith('Remove openai/gpt-6-astra'))
check('pinned row has a remove action', Boolean(removeButton))
fireEvent.click(removeButton)
await waitFor(() => {
  if (!calls.some((c) => c.method === 'DELETE')) throw new Error('no DELETE yet')
})
check('removing a pin deleted the overlay',
  calls.find((c) => c.method === 'DELETE').url === '/routing?model=openai%2Fgpt-6-astra',
  calls.find((c) => c.method === 'DELETE').url)

// -- 5.5 a pin naming a provider this model no longer offers -----------------
const STALE = 'meta/llama-9'
PINS[STALE] = { only: ['together'] }
MODELS.push({ id: STALE, name: 'Meta: Llama 9' })
PROVIDERS_BY_MODEL[STALE] = [PROVIDERS[2]]

fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes('Refresh')))
await waitFor(() => {
  if (!text().includes(STALE)) throw new Error('refreshed pin list not painted')
})

fireEvent.change(view.container.querySelector('input'), { target: { value: 'llama' } })
await waitFor(() => {
  if (!Array.from(view.container.querySelectorAll('button')).some((b) => b.textContent.includes(STALE))) {
    throw new Error('model row missing')
  }
})
fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes(STALE)))
await waitFor(() => {
  if (!text().includes('not available now')) throw new Error('stale provider row missing')
})
const staleRow = rows().find((r) => r.textContent.includes('together'))
check('kept a stale pinned slug visible', Boolean(staleRow))
check('flagged the stale slug as unavailable', staleRow?.getAttribute('data-unavailable') === 'true')
check('stale slug still counts as pinned', staleRow?.getAttribute('data-pinned') === 'true')
check('throughput column hidden when OpenRouter reports none', !text().includes('T/s'))

fireEvent.click(staleRow)
fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === 'Save pin'))
await waitFor(() => {
  if (!calls.some((c) => c.method === 'PUT' && c.body?.model === STALE)) throw new Error('no PUT for the stale model')
})
const staleSave = calls.filter((c) => c.method === 'PUT' && c.body?.model === STALE).at(-1)
check('unticking the stale slug clears the pin', JSON.stringify(staleSave.body) === JSON.stringify({ model: STALE, entry: {} }),
  JSON.stringify(staleSave.body))

// -- 5.6 a legacy backend payload (1.0.x) still renders real numbers ---------
// The dashboard module loads once per gateway process, so an upgraded UI can
// talk to an older providers_for_model for a while. Those payloads carry each
// endpoint's own pricing/quantization/uptime but no provider-level aggregates.
const LEGACY = 'legacy/model-1'
PINS[LEGACY] = { only: ['hashicorp'] }
MODELS.push({ id: LEGACY, name: 'Legacy: Model 1' })
PROVIDERS_BY_MODEL[LEGACY] = [
  {
    slug: 'hashicorp',
    name: 'Hashicorp',
    context_length: 8192,
    min_prompt_price: 0.000002,
    endpoints: [
      { tag: 'hashicorp/fp8', context_length: 8192, quantization: 'fp8', service_tier: null,
        pricing: { prompt: 0.000002, completion: 0.000009 }, status: 0, uptime_last_30m: 97.5 },
      { tag: 'hashicorp/fp4', context_length: 8192, quantization: 'fp4', service_tier: null,
        pricing: { prompt: 0.000001, completion: 0.000004 }, status: 0, uptime_last_30m: 91 }
    ]
  }
]

fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes('Refresh')))
await waitFor(() => {
  if (!text().includes(LEGACY)) throw new Error('legacy pin not painted')
})
fireEvent.change(view.container.querySelector('.orpp-pin ~ * input, input'), { target: { value: 'legacy' } })
fireEvent.change(view.container.querySelector('input'), { target: { value: 'legacy' } })
await waitFor(() => {
  const row = Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes(LEGACY))
  if (!row) throw new Error('legacy model row missing')
})
fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes(LEGACY)))
await waitFor(() => {
  if (!rows().some((r) => r.textContent.includes('hashicorp'))) throw new Error('legacy provider row missing')
})
const legacyRow = rows().find((r) => r.textContent.includes('hashicorp')).textContent
check('legacy payload: output price derived from endpoints', legacyRow.includes('$4.00'), legacyRow)
check('legacy payload: quantization derived from endpoints', legacyRow.includes('fp8, fp4'), legacyRow)
check('legacy payload: uptime derived from endpoints', legacyRow.includes('98%'), legacyRow)
check('legacy payload: endpoint count shown', legacyRow.includes('×2'), legacyRow)


// -- 5.7 the page says so when the gateway is running an older backend -------
SERVED_VERSION = '1.0.0'
fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.includes('Refresh')))
await waitFor(() => {
  if (!text().includes('Restart Hermes')) throw new Error('stale-backend warning missing')
})
check('warns when the gateway serves an older plugin version',
  text().includes('still running v1.0.0') && text().includes('v1.3.0'),
  text().match(/This page is v[^.]+\./)?.[0] || 'none')

cleanup()

// -- 6. status-bar chip -----------------------------------------------------
const chip = render(React.createElement(registrations[0].render))
await waitFor(() => {
  if (!chip.container.querySelector('button')) throw new Error('chip not painted')
})
check('chip paints a count', chip.container.textContent.trim().length > 0, chip.container.textContent)
fireEvent.click(chip.container.querySelector('button'))
check('chip navigates to its settings page',
  registry.navigations.includes('/settings?plugin=openrouter-provider-picker'), JSON.stringify(registry.navigations))
check('chip fired a haptic tap', registry.haptics >= 1)

// -- summary -----------------------------------------------------------------
const failed = results.filter(([, ok]) => !ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed  (${calls.length} backend calls)`)
if (failed.length) {
  console.log('FAILED:')
  failed.forEach(([label, , extra]) => console.log(` - ${label}${extra ? ` (${extra})` : ''}`))
}
process.exit(failed.length ? 1 : 0)
