/**
 * OpenRouter per-model provider routing — desktop UI.
 *
 * Adds Settings ▸ Plugins ▸ Provider Routing and a status-bar chip showing how
 * many models carry a pin. Reads and writes through the package's
 * `dashboard/plugin_api.py` (`ctx.rest`), which owns the config.yaml
 * round-trip and the OpenRouter catalog.
 *
 * Plain ESM, loaded uncompiled — UI is jsx() calls, not JSX syntax.
 * Only these imports resolve: @hermes/plugin-sdk, react, react/jsx-runtime.
 */

import {
  Badge, Button, EmptyState, ErrorState, GlyphSpinner, Separator, Switch,
  SearchField, SegmentedControl, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Tip, cn, haptic, host, icons, pluginSettingsHref, usePluginI18n, useQuery, useQueryClient
} from '@hermes/plugin-sdk'
import { useEffect, useMemo, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'openrouter-provider-picker'
// Kept in step with plugin.yaml. The dashboard module is imported once per
// gateway process, so after an upgrade the UI can be newer than the backend it
// talks to; comparing these two tells the user to restart instead of leaving
// them staring at columns of dashes.
const PLUGIN_VERSION = '1.3.0'

const EN = {
  title: 'Provider Routing',
  subtitle: 'Choose which upstream providers serve each OpenRouter model.',
  docs: 'How routing works',
  flatTitle: 'Defaults for every model',
  flatHint: 'Left on “OpenRouter default”, routing stays the aggregator’s own choice.',
  flatTiming: 'Flat defaults apply from your next session — a running chat keeps the routing it started with. Per-model pins apply immediately.',
  sort: 'Rank providers by',
  sortDefault: 'OpenRouter default',
  sortPrice: 'Price',
  sortThroughput: 'Throughput',
  sortLatency: 'Latency',
  dataCollection: 'Data collection',
  dataDefault: 'OpenRouter default',
  dataAllow: 'Allow',
  dataDeny: 'Deny',
  requireParameters: 'Only providers that support every request parameter',
  save: 'Save defaults',
  saved: 'Saved',
  reset: 'Clear defaults',
  pinsTitle: 'Per-model pins',
  pinsHint: 'A pin overrides the defaults for one model only. Models without a pin inherit them.',
  pickModel: 'Find a model…',
  pickHint: 'Search OpenRouter’s catalog by id or name, then pick the providers.',
  noMatches: 'No models match that search.',
  noPins: 'No models pinned yet.',
  unavailable: 'not available now',
  pinnedCount: (n) => `${n} pinned`,
  providersTitle: 'Providers serving this model',
  providersLoading: 'Loading providers…',
  providersEmpty: 'OpenRouter reported no endpoints for this model.',
  providerFilter: 'Filter providers by name or slug…',
  sortBy: 'Sort',
  sortPrice: 'Price',
  sortOutPrice: 'Output price',
  sortContext: 'Context',
  sortUptime: 'Uptime',
  sortThroughput: 'Throughput',
  sortName: 'Provider',
  sortAscending: 'ascending',
  sortDescending: 'descending',
  retentionLabel: 'Data',
  retentionAny: 'Any data policy',
  retentionNoTraining: 'No training',
  retentionNoRetention: 'No training or retention',
  retentionZdr: 'Zero retention only',
  quantLabel: 'Quant',
  quantAny: 'Any quantization',
  trainsBadge: 'trains',
  retainsBadge: 'retains',
  pinnedOnly: 'Pinned only',
  hideDown: 'Hide 0% uptime',
  noProvidersMatch: 'No providers match these filters.',
  shownCount: (shown, total) => `${shown} of ${total} providers`,
  colProvider: 'Provider',
  colContext: 'Context',
  colQuant: 'Quant',
  colIn: 'In $/M',
  colCache: 'Cache $/M',
  colOut: 'Out $/M',
  colThroughput: 'T/s',
  colUptime: 'Uptime',
  sortCache: 'Cache price',
  backendStale: (served, ui) =>
    `This page is v${ui}, but the gateway is still running v${served}. Restart Hermes to load the new backend — the cache price column fills in after that.`,
  endpointsCount: (n) => `${n} endpoints`,
  modeOnly: 'Only these',
  modeIgnore: 'Ignore these',
  modeHint: '“Only these” is a whitelist; “Ignore these” is a blacklist. With neither picked, the model inherits the defaults.',
  modelSortHint: 'Ranking for this model',
  inherit: 'Inherit',
  savePin: 'Save pin',
  clearPin: 'Remove pin',
  remove: 'Remove',
  loading: 'Loading routing…',
  loadFailed: 'Could not read provider routing.',
  retry: 'Retry',
  configPath: 'Written to',
  refresh: 'Refresh OpenRouter catalog',
  inUse: 'pinned',
  ctx: 'context',
  writeFailed: 'Could not save to config.yaml.'
}

const LOCALES = { en: EN }

// Disk plugins are not scanned by Tailwind: keep bespoke layout here, and use
// theme variables for every colour.
const CSS = `
.orpp-page{display:flex;flex-direction:column;gap:18px;width:100%;max-width:none;padding:20px 22px 40px;font-size:13px}
.orpp-head{display:flex;flex-direction:column;gap:3px}
.orpp-title{font-size:15px;font-weight:600}
.orpp-sub{color:var(--ui-text-tertiary)}
.orpp-card{border:1px solid var(--ui-stroke-secondary);border-radius:6px;padding:14px 16px;display:flex;flex-direction:column;gap:12px}
.orpp-card-title{font-weight:600}
.orpp-hint{color:var(--ui-text-tertiary);line-height:1.5}
.orpp-warn{border:1px solid var(--ui-stroke-secondary);border-radius:5px;padding:7px 10px;font-size:12px;line-height:1.5;color:var(--ui-text-secondary);background:color-mix(in srgb,var(--ui-accent) 12%,transparent)}
.orpp-row{display:flex;align-items:center;justify-content:space-between;gap:14px}
.orpp-row-label{display:flex;flex-direction:column;gap:2px;min-width:0}
.orpp-actions{display:flex;align-items:center;gap:10px}
.orpp-error{color:var(--ui-text-primary)}
.orpp-list{max-height:15rem;overflow-y:auto;overscroll-behavior:contain;border:1px solid var(--ui-stroke-tertiary);border-radius:5px;padding:3px}
.orpp-prov{display:flex;align-items:center;gap:9px;width:100%;padding:5px 7px;border-radius:4px;text-align:left;cursor:pointer;background:transparent;border:0;font:inherit;color:inherit}
.orpp-prov:hover{background:var(--chrome-action-hover)}
.orpp-mark{display:grid;place-items:center;width:14px;height:14px;flex-shrink:0;border-radius:3px;border:1px solid var(--ui-stroke-secondary);color:var(--ui-text-primary)}
.orpp-mark[data-on=true]{background:var(--ui-accent);border-color:var(--ui-accent);color:var(--ui-accent-foreground,var(--dt-background))}
.orpp-prov-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orpp-prov-meta{display:flex;align-items:center;gap:8px;color:var(--ui-text-quaternary);font-size:11px;flex-shrink:0}
.orpp-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.orpp-chip{border:1px solid var(--ui-stroke-secondary);border-radius:999px;padding:2px 9px;font:inherit;font-size:11px;line-height:1.6;color:var(--ui-text-tertiary);background:transparent;cursor:pointer}
.orpp-chip:hover{color:var(--ui-text-primary)}
.orpp-chip[data-on=true]{background:var(--ui-accent);border-color:var(--ui-accent);color:var(--ui-accent-foreground,var(--dt-background))}
.orpp-table{border:1px solid var(--ui-stroke-tertiary);border-radius:5px;overflow:hidden}
.orpp-thead,.orpp-tr{display:grid;grid-template-columns:1.5rem minmax(0,1.6fr) 4rem 4.5rem 4.5rem 4.5rem 4.5rem 3.5rem;align-items:center;gap:8px;padding:5px 8px;text-align:left}
.orpp-table[data-throughput=true] .orpp-thead,.orpp-table[data-throughput=true] .orpp-tr{grid-template-columns:1.5rem minmax(0,1.6fr) 4rem 4.5rem 4.5rem 4.5rem 4.5rem 3.5rem 3.5rem}
.orpp-thead{color:var(--ui-text-quaternary);font-size:11px;border-bottom:1px solid var(--ui-stroke-tertiary)}
.orpp-thead>span:nth-child(n+3){text-align:right}
.orpp-thead>span:first-child{grid-column:1/2}
.orpp-th{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orpp-th:hover{color:var(--ui-text-secondary)}
.orpp-th[data-active=true]{color:var(--ui-text-secondary);font-weight:600}
.orpp-th.orpp-num{text-align:right}
.orpp-tbody{max-height:34rem;overflow-y:auto;overscroll-behavior:contain}
.orpp-tr{width:100%;border:0;border-radius:0;background:transparent;font:inherit;color:inherit;cursor:pointer;border-bottom:1px solid var(--ui-stroke-tertiary)}
.orpp-tr:last-child{border-bottom:0}
.orpp-tr:hover{background:var(--chrome-action-hover)}
.orpp-tr[data-pinned=true]{background:color-mix(in srgb,var(--ui-accent) 9%,transparent)}
.orpp-tr[data-unavailable=true]{color:var(--ui-text-quaternary)}
.orpp-cell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-variant-numeric:tabular-nums}
.orpp-cell-name{display:flex;align-items:center;gap:6px;min-width:0}
.orpp-cell-name>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orpp-num{text-align:right;color:var(--ui-text-tertiary)}

.orpp-pin{display:flex;align-items:center;gap:10px;padding:5px 7px;border-radius:4px}
.orpp-pin:hover{background:var(--chrome-action-hover)}
.orpp-pin-model{flex:1;min-width:0;font-family:var(--font-mono,monospace);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orpp-spinner{display:flex;align-items:center;gap:7px;color:var(--ui-text-tertiary)}
.orpp-empty{color:var(--ui-text-tertiary);padding:8px 7px}
`

// ── helpers ──────────────────────────────────────────────────────────────────

const FLAT_KEYS = ['only', 'ignore', 'order', 'sort', 'require_parameters', 'data_collection']

function makeApi(ctx) {
  return {
    health: () => ctx.rest('/health'),
    state: () => ctx.rest('/state'),
    models: (q) => ctx.rest(`/models?q=${encodeURIComponent(q)}&limit=80`),
    providers: (model) => ctx.rest(`/providers?model=${encodeURIComponent(model)}`),
    saveModel: (model, entry) => ctx.rest('/routing', { method: 'PUT', body: { model, entry } }),
    clearModel: (model) => ctx.rest(`/routing?model=${encodeURIComponent(model)}`, { method: 'DELETE' }),
    saveFlat: (flat) => ctx.rest('/flat', { method: 'PUT', body: { flat } }),
    refresh: () => ctx.rest('/refresh', { method: 'POST' })
  }
}

function entrySummary(entry) {
  if (!entry || typeof entry !== 'object') return []
  const out = []
  if (Array.isArray(entry.only) && entry.only.length) out.push(`only: ${entry.only.join(', ')}`)
  if (Array.isArray(entry.ignore) && entry.ignore.length) out.push(`ignore: ${entry.ignore.join(', ')}`)
  if (Array.isArray(entry.order) && entry.order.length) out.push(`order: ${entry.order.join(' → ')}`)
  if (entry.sort) out.push(`sort: ${entry.sort}`)
  if (entry.require_parameters) out.push('require_parameters')
  if (entry.data_collection) out.push(`data: ${entry.data_collection}`)
  return out
}

/** A per-token price as a bare dollar figure — the column header carries "$/M". */
function moneyLabel(perToken) {
  if (typeof perToken !== 'number' || !Number.isFinite(perToken)) return '—'
  const perMillion = perToken * 1e6
  if (perMillion >= 1) return `$${perMillion.toFixed(2)}`
  if (perMillion >= 0.01) return `$${perMillion.toFixed(3)}`
  return `$${perMillion.toFixed(4)}`
}

function uptimeLabel(percent) {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return '—'
  return `${Math.round(percent)}%`
}

/** Tokens per second, as OpenRouter reports it for the last 30 minutes. */
function throughputLabel(tokensPerSecond) {
  if (typeof tokensPerSecond !== 'number' || !Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) return '—'
  return tokensPerSecond >= 100 ? String(Math.round(tokensPerSecond)) : tokensPerSecond.toFixed(1)
}

/** Default direction per column: prices cheapest-first, health/speed best-first. */
const SORT_DEFAULT_DIR = { price: 'asc', cache: 'asc', priceOut: 'asc', name: 'asc', context: 'desc', uptime: 'desc', throughput: 'desc' }

/** Stable sort over provider rows; nulls sort last regardless of direction. */
function sortProviderRows(rows, sort) {
  const mode = typeof sort === 'string' ? sort : sort?.mode
  const dir = (typeof sort === 'object' && sort?.dir) || SORT_DEFAULT_DIR[mode] || 'asc'
  const pick = {
    price: (row) => row.min_prompt_price,
    cache: (row) => row.min_cache_price,
    priceOut: (row) => row.min_completion_price,
    context: (row) => row.context_length,
    uptime: (row) => row.uptime_last_30m,
    throughput: (row) => row.throughput_last_30m
  }[mode]
  const copy = [...rows]
  if (!pick) {
    return copy.sort((a, b) => {
      const cmp = String(a.name).localeCompare(String(b.name))
      return dir === 'desc' ? -cmp : cmp
    })
  }
  const ascending = dir !== 'desc'
  return copy.sort((a, b) => {
    const av = pick(a)
    const bv = pick(b)
    if (av == null && bv == null) return String(a.name).localeCompare(String(b.name))
    if (av == null) return 1
    if (bv == null) return -1
    return ascending ? av - bv : bv - av
  })
}

function contextLabel(tokens) {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens)) return null
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}K ${EN.ctx}` : `${tokens} ${EN.ctx}`
}

/** Compact context for a table cell: 1048576 -> "1M", 200000 -> "200K". */
function contextCell(tokens) {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '—'
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`
  return String(tokens)
}

function draftFrom(entry) {
  const e = entry && typeof entry === 'object' ? entry : {}
  const ignore = Array.isArray(e.ignore) && e.ignore.length > 0
  return {
    mode: ignore ? 'ignore' : 'only',
    slugs: (ignore ? e.ignore : e.only) || [],
    sort: e.sort || 'inherit',
    // Preserved verbatim so editing the whitelist never drops an order list.
    order: Array.isArray(e.order) && e.order.length ? e.order : undefined
  }
}

function entryFrom(draft) {
  const entry = {}
  if (draft.slugs.length) entry[draft.mode] = draft.slugs
  if (draft.sort && draft.sort !== 'inherit') entry.sort = draft.sort
  if (draft.order && draft.order.length) entry.order = draft.order
  return entry
}

function sameStringList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function flatFormFrom(flat) {
  const f = flat && typeof flat === 'object' ? flat : {}
  return {
    sort: f.sort || 'default',
    data_collection: f.data_collection || 'default',
    require_parameters: Boolean(f.require_parameters),
    extra: FLAT_KEYS.reduce((acc, key) => {
      if (key in f && !['sort', 'data_collection', 'require_parameters'].includes(key)) acc[key] = f[key]
      return acc
    }, {})
  }
}

function sameFlatForm(a, b) {
  return (
    a.sort === b.sort &&
    a.data_collection === b.data_collection &&
    a.require_parameters === b.require_parameters &&
    sameStringList(a.extra.only || [], b.extra.only || []) &&
    sameStringList(a.extra.ignore || [], b.extra.ignore || []) &&
    sameStringList(a.extra.order || [], b.extra.order || [])
  )
}

function failure(result) {
  return result && result.ok === false ? String(result.error || 'unknown error') : ''
}

// ── pieces ───────────────────────────────────────────────────────────────────

function ChoiceSelect({ value, onChange, items, width = 'w-48' }) {
  return jsxs(Select, {
    value,
    onValueChange: onChange,
    children: [
      jsx(SelectTrigger, { className: width, children: jsx(SelectValue, {}) }),
      jsx(SelectContent, {
        children: items.map(([id, label]) => jsx(SelectItem, { value: id, children: label }, id))
      })
    ]
  })
}

function Chip({ on, onClick, children }) {
  return jsx('button', {
    type: 'button',
    className: 'orpp-chip',
    'data-on': Boolean(on),
    'aria-pressed': Boolean(on),
    onClick,
    children
  })
}

function SortSelect({ value, onChange, inherit }) {
  const t = usePluginI18n(ID)
  const items = inherit
    ? [['inherit', t('inherit')], ['price', t('sortPrice')], ['throughput', t('sortThroughput')], ['latency', t('sortLatency')]]
    : [['default', t('sortDefault')], ['price', t('sortPrice')], ['throughput', t('sortThroughput')], ['latency', t('sortLatency')]]
  return jsx(ChoiceSelect, { value, onChange, items })
}

function DataCollectionSelect({ value, onChange }) {
  const t = usePluginI18n(ID)
  return jsx(ChoiceSelect, {
    value,
    onChange,
    items: [['default', t('dataDefault')], ['allow', t('dataAllow')], ['deny', t('dataDeny')]]
  })
}

function InlineError({ children }) {
  return jsx('div', { className: 'orpp-hint orpp-error', role: 'alert', children })
}

function FlatDefaults({ api, flat, onSaved }) {
  const t = usePluginI18n(ID)
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => flatFormFrom(flat))
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setForm(flatFormFrom(flat))
    setSaved(false)
  }, [flat])

  const dirty = !sameFlatForm(form, flatFormFrom(flat))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const persist = async (next) => {
    setBusy(true)
    setError('')
    try {
      const payload = { ...next.extra }
      if (next.sort !== 'default') payload.sort = next.sort
      if (next.data_collection !== 'default') payload.data_collection = next.data_collection
      if (next.require_parameters) payload.require_parameters = true
      const result = await api.saveFlat(payload)
      const message = failure(result)
      if (message) setError(message)
      else {
        setSaved(true)
        queryClient.invalidateQueries({ queryKey: [ID, 'state'] })
        onSaved?.(result)
      }
    } catch (err) {
      setError(`${t('writeFailed')} ${err?.message || err}`)
    } finally {
      setBusy(false)
    }
  }

  return jsxs('section', {
    className: 'orpp-card',
    children: [
      jsx('div', { className: 'orpp-card-title', children: t('flatTitle') }),
      jsx('div', { className: 'orpp-hint', children: t('flatHint') }),
      jsx('div', { className: 'orpp-hint', children: t('flatTiming') }),
      jsxs('div', {
        className: 'orpp-row',
        children: [
          jsx('div', { className: 'orpp-row-label', children: jsx('span', { children: t('sort') }) }),
          jsx(SortSelect, { value: form.sort, onChange: (sort) => setForm({ ...form, sort }) })
        ]
      }),
      jsxs('div', {
        className: 'orpp-row',
        children: [
          jsx('div', { className: 'orpp-row-label', children: jsx('span', { children: t('dataCollection') }) }),
          jsx(DataCollectionSelect, {
            value: form.data_collection,
            onChange: (data_collection) => setForm({ ...form, data_collection })
          })
        ]
      }),
      jsxs('div', {
        className: 'orpp-row',
        children: [
          jsx('div', {
            className: 'orpp-row-label',
            children: jsx('span', { children: t('requireParameters') })
          }),
          jsx(Switch, {
            checked: form.require_parameters,
            onCheckedChange: (require_parameters) => setForm({ ...form, require_parameters: Boolean(require_parameters) }),
            'aria-label': t('requireParameters')
          })
        ]
      }),
      error ? jsx(InlineError, { children: error }) : null,
      jsxs('div', {
        className: 'orpp-actions',
        children: [
          jsx(Button, {
            size: 'sm',
            loading: busy,
            disabled: !dirty,
            onClick: () => persist(form),
            children: t('save')
          }),
          jsx(Button, {
            variant: 'ghost',
            size: 'sm',
            disabled: busy || !Object.keys(flat || {}).length,
            onClick: () => persist({ sort: 'default', data_collection: 'default', require_parameters: false, extra: {} }),
            children: t('reset')
          }),
          !dirty && saved ? jsx(Badge, { variant: 'success', children: t('saved') }) : null
        ]
      })
    ]
  })
}

function ProviderLine({ provider, checked, onToggle, showThroughput }) {
  const t = usePluginI18n(ID)
  return jsxs('button', {
    type: 'button',
    className: 'orpp-tr',
    'data-pinned': Boolean(checked),
    'data-unavailable': Boolean(provider.unavailable),
    'aria-pressed': Boolean(checked),
    onClick: onToggle,
    children: [
      jsx('span', { className: 'orpp-mark', 'data-on': checked, 'aria-hidden': true, children: checked ? jsx(icons.Check, { className: 'size-2.5' }) : null }),
      jsxs('span', {
        className: 'orpp-cell orpp-cell-name',
        title: provider.unavailable ? `${provider.slug} — not served for this model` : provider.range,
        children: [
          jsx('span', { children: provider.name }),
          jsx(Badge, { variant: 'outline', size: 'xs', children: provider.slug }),
          provider.trains ? jsx(Badge, { variant: 'muted', size: 'xs', title: 'trains on your prompts', children: t('trainsBadge') }) : null,
          provider.retains ? jsx(Badge, { variant: 'muted', size: 'xs', title: 'retains prompts', children: t('retainsBadge') }) : null,
          provider.unavailable
            ? jsx(Badge, { variant: 'muted', size: 'xs', children: t('unavailable') })
            : provider.endpoint_count > 1
              ? jsx('span', { className: 'orpp-hint', children: `×${provider.endpoint_count}` })
              : null
        ]
      }),
      jsx('span', { className: 'orpp-cell orpp-num', children: contextCell(provider.context_length) }),
      jsx('span', {
        className: 'orpp-cell orpp-num',
        title: provider.quantizations?.length ? provider.quantizations.join(', ') : undefined,
        children: provider.quantizations?.length ? provider.quantizations.join(', ') : '—'
      }),
      jsx('span', { className: 'orpp-cell orpp-num', children: moneyLabel(provider.min_prompt_price) }),
      jsx('span', { className: 'orpp-cell orpp-num', children: moneyLabel(provider.min_cache_price) }),
      jsx('span', { className: 'orpp-cell orpp-num', children: moneyLabel(provider.min_completion_price) }),
      showThroughput
        ? jsx('span', {
            className: 'orpp-cell orpp-num',
            title: 'median tokens/s over the last 30 minutes, for this provider’s fastest endpoint',
            children: throughputLabel(provider.throughput_last_30m)
          })
        : null,
      jsx('span', { className: 'orpp-cell orpp-num', children: uptimeLabel(provider.uptime_last_30m) })
    ]
  })
}

/** Slugs a pin still names that this model no longer offers — kept, so removable. */
function staleRows(pinnedSlugs, providers) {
  return pinnedSlugs
    .filter((slug) => !providers.some((provider) => provider.slug === slug))
    .map((slug) => ({
      slug,
      name: slug,
      context_length: null,
      min_prompt_price: null,
      min_cache_price: null,
      min_completion_price: null,
      throughput_last_30m: null,
      uptime_last_30m: null,
      quantizations: [],
      service_tiers: [],
      endpoint_count: 0,
      endpoints: [],
      trains: false,
      retains: false,
      zdr: false,
      unavailable: true
    }))
}

/**
 * Fill a provider row's numbers from its own `endpoints` when the backend did not
 * aggregate them.
 *
 * The dashboard API module is imported once per gateway process, so a plugin
 * upgrade can leave an older `providers_for_model` serving this page until the
 * gateway restarts. Older payloads still carry every endpoint's own pricing,
 * quantization and uptime, so the table can show real numbers either way
 * instead of a column of dashes.
 */
function normalizeProvider(raw) {
  const endpoints = Array.isArray(raw.endpoints) ? raw.endpoints : []
  const numbers = (pick) =>
    endpoints
      .map(pick)
      .filter((value) => typeof value === 'number' && Number.isFinite(value))
  const prices = (key) =>
    endpoints
      .map((endpoint) => endpoint?.pricing?.[key])
      .filter((value) => typeof value === 'number' && Number.isFinite(value))
  const lowest = (values) => (values.length ? Math.min(...values) : null)
  const highest = (values) => (values.length ? Math.max(...values) : null)
  const quantizations =
    Array.isArray(raw.quantizations) && raw.quantizations.length
      ? raw.quantizations
      : [...new Set(endpoints.map((endpoint) => endpoint?.quantization).filter((q) => q && q !== 'unknown'))]

  return {
    ...raw,
    min_prompt_price: raw.min_prompt_price ?? lowest(prices('prompt')),
    min_completion_price: raw.min_completion_price ?? lowest(prices('completion')),
    min_cache_price: raw.min_cache_price ?? lowest(prices('cache')),
    uptime_last_30m: raw.uptime_last_30m ?? highest(numbers((endpoint) => endpoint?.uptime_last_30m)),
    throughput_last_30m: raw.throughput_last_30m ?? highest(numbers((endpoint) => endpoint?.throughput_last_30m)),
    quantizations,
    endpoint_count: raw.endpoint_count ?? endpoints.length
  }
}

function ProviderPicker({ providers, pinnedSlugs, onToggle }) {
  const t = usePluginI18n(ID)
  const [needle, setNeedle] = useState('')
  const [sort, setSort] = useState({ mode: 'price', dir: 'asc' })
  const [retention, setRetention] = useState('any')
  const [quant, setQuant] = useState('any')
  const [pinnedOnly, setPinnedOnly] = useState(false)
  const [hideDown, setHideDown] = useState(false)

  const rows = useMemo(() => {
    const live = providers.map(normalizeProvider)
    return sortProviderRows([...live, ...staleRows(pinnedSlugs, live)], sort)
  }, [providers, pinnedSlugs, sort])

  const quantOptions = useMemo(() => {
    const known = new Set()
    let unknown = false
    for (const row of rows) {
      if (row.quantizations?.length) row.quantizations.forEach((value) => known.add(value))
      else if (!row.unavailable) unknown = true
    }
    return [...[...known].sort(), ...(unknown ? ['unknown'] : [])]
  }, [rows])

  const visible = useMemo(() => {
    const term = needle.trim().toLowerCase()
    return rows.filter((row) => {
      if (pinnedOnly && !pinnedSlugs.includes(row.slug)) return false
      if (hideDown && row.uptime_last_30m === 0) return false
      if (retention === 'no_training' && row.trains) return false
      if (retention === 'no_retention' && (row.trains || row.retains)) return false
      if (retention === 'zdr' && row.zdr !== true) return false
      if (quant !== 'any') {
        const list = row.quantizations || []
        if (quant === 'unknown' ? list.length > 0 : !list.includes(quant)) return false
      }
      if (!term) return true
      return `${row.name} ${row.slug}`.toLowerCase().includes(term)
    })
  }, [rows, needle, pinnedOnly, hideDown, retention, quant, pinnedSlugs])

  const hasThroughput = useMemo(
    () => rows.some((row) => typeof row.throughput_last_30m === 'number' && row.throughput_last_30m > 0),
    [rows]
  )

  const sortItems = [
    ['price', t('sortPrice')],
    ['cache', t('sortCache')],
    ['priceOut', t('sortOutPrice')],
    ['context', t('sortContext')],
    ['uptime', t('sortUptime')],
    ...(hasThroughput ? [['throughput', t('sortThroughput')]] : []),
    ['name', t('sortName')]
  ]

  const retentions = [
    ['any', t('retentionAny')],
    ['no_training', t('retentionNoTraining')],
    ['no_retention', t('retentionNoRetention')],
    ['zdr', t('retentionZdr')]
  ]

  const changeSort = (mode) => {
    setSort((current) =>
      current.mode === mode
        ? { mode, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { mode, dir: SORT_DEFAULT_DIR[mode] || 'asc' }
    )
  }

  const headerCell = (label, mode, className) => {
    const active = sort.mode === mode
    const arrow = active ? (sort.dir === 'asc' ? ' ▴' : ' ▾') : ''
    return jsx('button', {
      type: 'button',
      className,
      'data-active': active,
      'aria-label': `${label} — sort by this column, then flip direction`,
      title: active ? `${t(sort.dir === 'asc' ? 'sortAscending' : 'sortDescending')} — click to flip` : `${label} — click to sort`,
      onClick: () => changeSort(mode),
      children: `${label}${arrow}`
    }, mode)
  }

  return jsxs('div', {
    children: [
      jsxs('div', {
        className: 'orpp-tools',
        children: [
          jsx(SearchField, {
            placeholder: t('providerFilter'),
            value: needle,
            onChange: setNeedle,
            variant: 'box',
            containerClassName: 'flex-1',
            'aria-label': t('providerFilter')
          }),
          jsx(ChoiceSelect, {
            value: sort.mode,
            onChange: changeSort,
            items: sortItems,
            width: 'w-40'
          }),
          jsx(ChoiceSelect, {
            value: retention,
            onChange: setRetention,
            items: retentions,
            width: 'w-44'
          }),
          jsx(ChoiceSelect, {
            value: quant,
            onChange: setQuant,
            items: [['any', t('quantAny')], ...quantOptions.map((value) => [value, value])],
            width: 'w-36'
          }),
          jsx(Chip, { on: pinnedOnly, onClick: () => setPinnedOnly(!pinnedOnly), children: t('pinnedOnly') }),
          jsx(Chip, { on: hideDown, onClick: () => setHideDown(!hideDown), children: t('hideDown') })
        ]
      }),
      jsxs('div', {
        className: 'orpp-table',
        'data-throughput': hasThroughput,
        children: [
          jsxs('div', {
            className: 'orpp-thead',
            children: [
              jsx('span', { 'aria-hidden': true, children: '' }, 'mark'),
              headerCell(t('colProvider'), 'name', 'orpp-th orpp-cell'),
              headerCell(t('colContext'), 'context', 'orpp-th orpp-cell orpp-num'),
              jsx('span', { className: 'orpp-th orpp-cell orpp-num', children: t('colQuant') }, 'quant'),
              headerCell(t('colIn'), 'price', 'orpp-th orpp-cell orpp-num'),
              headerCell(t('colCache'), 'cache', 'orpp-th orpp-cell orpp-num'),
              headerCell(t('colOut'), 'priceOut', 'orpp-th orpp-cell orpp-num'),
              hasThroughput ? headerCell(t('colThroughput'), 'throughput', 'orpp-th orpp-cell orpp-num') : null,
              headerCell(t('colUptime'), 'uptime', 'orpp-th orpp-cell orpp-num')
            ]
          }),
          visible.length === 0
            ? jsx('div', { className: 'orpp-empty', children: t('noProvidersMatch') })
            : jsx('div', {
                className: 'orpp-tbody',
                children: visible.map((row) =>
                  jsx(
                    ProviderLine,
                    {
                      provider: row,
                      checked: pinnedSlugs.includes(row.slug),
                      showThroughput: hasThroughput,
                      onToggle: () => onToggle(row.slug)
                    },
                    row.slug
                  )
                )
              })
        ]
      }),
      jsx('div', { className: 'orpp-hint', children: t('shownCount', visible.length, rows.length) })
    ]
  })
}


function ModelEditor({ api, model, entry, onSaved }) {
  const t = usePluginI18n(ID)
  const queryClient = useQueryClient()
  const providersQuery = useQuery({
    queryKey: [ID, 'providers', model],
    queryFn: () => api.providers(model),
    enabled: Boolean(model),
    staleTime: 300000,
    retry: 0
  })

  const [draft, setDraft] = useState(() => draftFrom(entry))
  useEffect(() => {
    setDraft(draftFrom(entry))
  }, [model, entry])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const payload = providersQuery.data?.providers || []
  const toggle = (slug) => {
    const has = draft.slugs.includes(slug)
    setDraft({ ...draft, slugs: has ? draft.slugs.filter((s) => s !== slug) : [...draft.slugs, slug] })
  }

  const persist = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await api.saveModel(model, entryFrom(draft))
      const message = failure(result)
      if (message) setError(message)
      else {
        queryClient.invalidateQueries({ queryKey: [ID, 'state'] })
        queryClient.invalidateQueries({ queryKey: [ID, 'providers', model] })
        onSaved?.()
      }
    } catch (err) {
      setError(`${t('writeFailed')} ${err?.message || err}`)
    } finally {
      setBusy(false)
    }
  }

  const clear = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await api.clearModel(model)
      const message = failure(result)
      if (message) setError(message)
      else {
        setDraft(draftFrom({}))
        queryClient.invalidateQueries({ queryKey: [ID, 'state'] })
        onSaved?.()
      }
    } catch (err) {
      setError(`${t('writeFailed')} ${err?.message || err}`)
    } finally {
      setBusy(false)
    }
  }

  const pinnedSlugs = draft.slugs

  return jsxs('section', {
    className: 'orpp-card',
    children: [
      jsxs('div', {
        className: 'orpp-row',
        children: [
          jsx('div', {
            className: 'orpp-row-label',
            children: jsxs('span', {
              children: [jsx('strong', { children: model }), ' · ', t('providersTitle')]
            })
          }),
          jsx(SegmentedControl, {
            value: draft.mode,
            onChange: (mode) => setDraft({ ...draft, mode }),
            options: [
              { id: 'only', label: t('modeOnly') },
              { id: 'ignore', label: t('modeIgnore') }
            ]
          })
        ]
      }),
      jsx('div', { className: 'orpp-hint', children: t('modeHint') }),

      providersQuery.isLoading
        ? jsxs('div', { className: 'orpp-spinner', children: [jsx(GlyphSpinner, {}), t('providersLoading')] })
        : providersQuery.isError
          ? jsx(InlineError, { children: String(providersQuery.error?.message || providersQuery.error) })
          : payload.length === 0 && pinnedSlugs.length === 0
            ? jsx('div', { className: 'orpp-hint', children: t('providersEmpty') })
            : jsx(ProviderPicker, { providers: payload, pinnedSlugs, onToggle: toggle }),

      jsxs('div', {
        className: 'orpp-row',
        children: [
          jsx('div', { className: 'orpp-row-label', children: jsx('span', { children: t('modelSortHint') }) }),
          jsx(SortSelect, {
            value: draft.sort,
            inherit: true,
            onChange: (sort) => setDraft({ ...draft, sort })
          })
        ]
      }),

      error ? jsx(InlineError, { children: error }) : null,

      jsxs('div', {
        className: 'orpp-actions',
        children: [
          jsx(Button, { size: 'sm', loading: busy, onClick: persist, children: t('savePin') }),
          jsx(Button, {
            variant: 'ghost',
            size: 'sm',
            disabled: busy || !entry || Object.keys(entry).length === 0,
            onClick: clear,
            children: t('clearPin')
          }),
          jsxs('span', {
            className: 'orpp-hint',
            children: [t('configPath'), ' ', jsx('code', { children: 'provider_routing.models.' }), model]
          })
        ]
      })
    ]
  })
}

function PinRow({ api, model, entry, onChanged }) {
  const t = usePluginI18n(ID)
  const [busy, setBusy] = useState(false)
  const summary = entrySummary(entry)
  const remove = async () => {
    setBusy(true)
    try {
      await api.clearModel(model)
      onChanged?.()
    } finally {
      setBusy(false)
    }
  }
  return jsxs('div', {
    className: 'orpp-pin',
    children: [
      jsx('span', { className: 'orpp-pin-model', children: model }),
      jsxs('span', {
        className: 'orpp-prov-meta',
        children: summary.map((line, index) => jsx(Badge, { variant: 'muted', size: 'xs', children: line }, index))
      }),
      jsx(Tip, {
        label: t('remove'),
        children: jsx(Button, {
          variant: 'ghost',
          size: 'icon-xs',
          disabled: busy,
          'aria-label': `${t('remove')} ${model}`,
          onClick: remove,
          children: jsx(icons.Trash2, {})
        })
      })
    ]
  })
}

function RoutingPage({ ctx }) {
  const t = usePluginI18n(ID)
  const api = useMemo(() => makeApi(ctx), [ctx])
  const queryClient = useQueryClient()
  const stateQuery = useQuery({
    queryKey: [ID, 'state'],
    queryFn: () => api.state(),
    staleTime: 4000,
    retry: 1
  })

  const healthQuery = useQuery({
    queryKey: [ID, 'health'],
    queryFn: () => api.health(),
    staleTime: 60000,
    retry: 0
  })

  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [model, setModel] = useState('')

  useEffect(() => {
    const handle = setTimeout(() => setQuery(search.trim()), 300)
    return () => clearTimeout(handle)
  }, [search])

  const modelsQuery = useQuery({
    queryKey: [ID, 'models', query],
    queryFn: () => api.models(query),
    enabled: query.length >= 2,
    staleTime: 600000,
    retry: 0
  })

  const state = stateQuery.data
  const pins = state && typeof state.models === 'object' && state.models ? state.models : {}
  const pinNames = Object.keys(pins).sort()

  const invalidate = () => queryClient.invalidateQueries({ queryKey: [ID, 'state'] })

  if (stateQuery.isLoading) {
    return jsxs('div', { className: 'orpp-page', children: [
      jsxs('div', { className: 'orpp-spinner', children: [jsx(GlyphSpinner, {}), t('loading')] })
    ] })
  }

  if (stateQuery.isError || (state && state.ok === false)) {
    const message = state?.error || String(stateQuery.error?.message || stateQuery.error || '')
    return jsx('div', {
      className: 'orpp-page',
      children: jsx(ErrorState, {
        title: t('loadFailed'),
        description: message,
        children: jsx(Button, { size: 'sm', onClick: () => stateQuery.refetch(), children: t('retry') })
      })
    })
  }

  const results = (modelsQuery.data?.models || []).filter((row) => row && row.id)
  const servedVersion = String(healthQuery.data?.version || '')
  const backendStale = Boolean(servedVersion) && servedVersion !== 'unknown' && servedVersion !== PLUGIN_VERSION

  return jsxs('div', {
    className: 'orpp-page',
    children: [
      jsxs('div', {
        className: 'orpp-head',
        children: [
          jsx('div', { className: 'orpp-title', children: t('title') }),
          jsx('div', { className: 'orpp-sub', children: t('subtitle') }),
          jsxs('div', {
            className: 'orpp-hint',
            children: [
              t('configPath'),
              ' ',
              jsx('code', { children: state?.config_path || 'config.yaml' }),
              state?.config_path
                ? jsx(Button, {
                    variant: 'text',
                    size: 'inline',
                    onClick: () => ctx.os.revealPath(`${state.config_path}`),
                    children: ' · reveal'
                  })
                : null
            ]
          })
        ]
      }),

      backendStale
        ? jsx('div', { className: 'orpp-warn', children: t('backendStale', servedVersion, PLUGIN_VERSION) })
        : null,

      jsx(FlatDefaults, { api, flat: state?.flat, onSaved: invalidate }),

      jsxs('section', {
        className: 'orpp-card',
        children: [
          jsx('div', { className: 'orpp-card-title', children: t('pinsTitle') }),
          jsx('div', { className: 'orpp-hint', children: t('pinsHint') }),

          jsx(SearchField, {
            placeholder: t('pickModel'),
            value: search,
            onChange: setSearch,
            variant: 'box',
            containerClassName: 'w-full',
            loading: modelsQuery.isFetching,
            'aria-label': t('pickModel')
          }),

          query.length >= 2
            ? modelsQuery.isError
              ? jsx(InlineError, { children: String(modelsQuery.error?.message || modelsQuery.error) })
              : results.length === 0 && !modelsQuery.isFetching
                ? jsx('div', { className: 'orpp-empty', children: t('noMatches') })
                : jsx('div', {
                    className: 'orpp-list',
                    children: results.map((row) =>
                      jsxs('button', {
                        type: 'button',
                        className: 'orpp-prov',
                        'aria-pressed': model === row.id,
                        onClick: () => {
                          haptic('tap')
                          setModel(row.id)
                        },
                        children: [
                          jsx('span', { className: 'orpp-prov-name', children: row.id }),
                          jsxs('span', {
                            className: 'orpp-prov-meta',
                            children: [
                              row.id in pins
                                ? jsx(Badge, { variant: 'default', size: 'xs', children: t('inUse') })
                                : null,
                              jsx('span', { children: row.name })
                            ]
                          })
                        ]
                      }, row.id)
                    )
                  })
            : jsx('div', { className: 'orpp-hint', children: t('pickHint') }),

          model ? jsx(ModelEditor, { api, model, entry: pins[model], onSaved: invalidate }) : null
        ]
      }),

      jsxs('section', {
        className: 'orpp-card',
        children: [
          jsxs('div', {
            className: 'orpp-row',
            children: [
              jsx('div', { className: 'orpp-card-title', children: t('pinnedCount', pinNames.length) }),
              jsx(Button, {
                variant: 'ghost',
                size: 'xs',
                onClick: async () => {
                  await api.refresh()
                  queryClient.invalidateQueries({ queryKey: [ID] })
                },
                children: jsxs('span', {
                  className: 'flex items-center gap-1',
                  children: [jsx(icons.RefreshCw, {}), t('refresh')]
                })
              })
            ]
          }),
          jsx(Separator, {}),
          pinNames.length === 0
            ? jsx(EmptyState, { title: t('noPins') })
            : jsx('div', {
                children: pinNames.map((name) =>
                  jsx(PinRow, { api, model: name, entry: pins[name], onChanged: invalidate }, name)
                )
              })
        ]
      })
    ]
  })
}

function RoutingChip({ ctx }) {
  const t = usePluginI18n(ID)
  const api = useMemo(() => makeApi(ctx), [ctx])
  const stateQuery = useQuery({
    queryKey: [ID, 'state'],
    queryFn: () => api.state(),
    staleTime: 30000,
    refetchInterval: 60000,
    retry: 1
  })
  const pins = stateQuery.data?.models || {}
  const count = Object.keys(pins).length
  return jsx(Tip, {
    label: count ? `${t('title')} — ${t('pinnedCount', count)}` : t('title'),
    children: jsxs('button', {
      type: 'button',
      className: cn(
        'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] transition-colors',
        'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
      ),
      onClick: () => {
        haptic('tap')
        host.navigate(pluginSettingsHref(ID))
      },
      children: [jsx(icons.Network, { className: 'size-3' }), count ? String(count) : '—']
    })
  })
}

export default {
  id: ID,
  name: 'OpenRouter Provider Routing',
  description: 'Pick which upstream providers serve each OpenRouter model.',
  register(ctx) {
    ctx.i18n.register(LOCALES)

    const style = document.createElement('style')
    style.textContent = CSS
    document.head.append(style)
    ctx.onDispose(() => style.remove())

    ctx.registerSettingsPage?.({
      id: 'routing',
      title: EN.title,
      icon: 'server-process',
      order: 5,
      render: () => jsx(RoutingPage, { ctx })
    })

    ctx.register({
      id: 'chip',
      area: 'statusBar.right',
      order: 125,
      render: () => jsx(RoutingChip, { ctx })
    })
  }
}
