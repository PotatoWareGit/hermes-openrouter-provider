# Catalog PR — copy/paste reference

**Branch:** `update-openrouter-provider-picker-1.1` (update PR; the original submission was `add-openrouter-provider-picker`)
**File touched:** `plugin-catalog/openrouter-provider-picker.yaml`
**Entry name:** `openrouter-provider-picker` · **Pin:** `c007874ddc9931b3caf6fe5bbcc9691f1da37ce3` · **Version:** `1.0.1` → `1.1.0`
**Commit range for review:** `afba3e6..c007874`

---

## PR title

```
openrouter-provider-picker: 1.1.0 — sortable/filterable provider table
```

## PR body

Bumps the catalog pin `afba3e648ecbfd18688f845e9f3ec7cf86315ff5` (1.0.1) to
`c007874ddc9931b3caf6fe5bbcc9691f1da37ce3` (1.1.0).

### What changed in this range

The per-model editor used to list upstream providers as flat rows carrying a price tag.
That does not hold up on models OpenRouter serves from many upstreams — one of the
maintainer's own models, `deepseek/deepseek-v4.1-flash-1017`, has 63 endpoints across 42
providers. The list is now a table shaped like OpenRouter's own provider list:

- **columns:** provider + routing slug + endpoint count, context window, quantization,
  input price and output price per million tokens, and 30-minute uptime;
- **sorting:** price, output price, context, uptime, throughput, name — from the dropdown
  or by clicking a column header, with nulls always last;
- **filtering:** a name/slug filter plus "Pinned only" and "Hide 0% uptime" toggles, and an
  `N of M providers` count for the current slice;
- **stale pins stay visible:** a slug the pin still names but OpenRouter no longer serves
  for that model is rendered as `not available now` and can be unticked. Before this it was
  invisible in the UI and only removable by hand-editing `config.yaml`.

Under it, `providers_for_model` now aggregates each provider group's best numbers — highest
context, cheapest input and output price, highest uptime and throughput, lowest latency —
instead of only the input price, and normalises every endpoint's numbers so a missing metric
is `null`, never `NaN`. `/health` reports the version read from `plugin.yaml` instead of a
hardcoded string that had already drifted.

No new network destinations, no new permissions, and no change to what is written to
`config.yaml`: the same `provider_routing` / `provider_routing.models.<id>` keys, still
through the comment-preserving `atomic_config_replace` round-trip.

### Surfaces used

- Desktop plugin SDK: `ctx.registerSettingsPage`, a `statusBar.right` contribution,
  `ctx.rest`, `ctx.i18n`, `ctx.os.revealPath`. No DOM reaching, no `window.hermesDesktop`,
  no `eval`, no `import()` beyond `@hermes/plugin-sdk` / `react`.
- `ctx.register_tool` for the single tool.
- A `dashboard/plugin_api.py` FastAPI router mounted at `/api/plugins/<id>/`.
- Config access through `hermes_cli.config.read_user_config_raw` / `atomic_config_replace`
  (the same round-trip the gateway's own `config.set` saves through), so ruamel comments
  survive and a dotted model id stays one literal YAML key.

### Disclosure

- **Network:** calls public, unauthenticated `openrouter.ai` endpoints (`/api/v1/models`,
  `/api/v1/models/<id>/endpoints`, and — best-effort, for throughput/latency — the model page's
  `/api/frontend/v1/stats/endpoint` feed) to build the model and provider lists. Responses are
  cached in-process (15 min for models/endpoints, 60 min for provider names), refreshed on
  demand. No other third party, no telemetry, no usage reporting, no self-update.
- **Local writes:** reads and rewrites the active profile's `config.yaml` — only the
  `provider_routing` block, via the comment-preserving atomic replace.
- **Credentials:** none. It needs no API key, stores none, and reads no credential store.
- **Scope:** OpenRouter only. Nous Portal ignores caller-supplied routing, so the plugin is
  inert there.

### Validation

`hermes plugins validate <checkout> --install-deps` at `c007874`:

```
✓ manifest, manifest fields, requires_hermes '>=0.23.0', config schema, requires_env, oauth
✓ loadable — entry: __init__.py, desktop/plugin.js
✓ python dependencies — none declared
✓ capability probe, declared tools/hooks/middleware — match registrations
✓ built-in tool collisions — none
✓ security scan — safe
✓ no core override
✓ desktop surface — stays inside the plugin SDK surface
Validation passed.
```

Test suites at the pinned tree:

- `tests/test_desktop_ui.mjs` — 55/55 checks: the real `desktop/plugin.js` rendered in
  jsdom with a stubbed SDK and a faked backend, asserting the request bodies the UI sends,
  including the new sort/filter assertions and stale-pin removal.
- `tests/test_backend_http.py` — every route over real HTTP against a real `config.yaml`
  (snapshot + byte-identical restore), against the live OpenRouter API.
- `tests/test_tool.py` — the `openrouter_provider_routing` tool through its real
  `register()` path.

---

## Original submission (1.0.1, merged) — reference

Title: `Add openrouter-provider-picker to the catalog`. Body: the "What it does" text below,
the surfaces and disclosure above, plus the validation block. Install path verified
end-to-end from the public repo in a throwaway `HERMES_HOME`: clone → checkout at the pin →
`plugins doctor` OK, 1 tool registered.

### What it does (as of 1.0.1)

Sets which upstream providers serve each OpenRouter model. Hermes already reads
`provider_routing` / `provider_routing.models.<id>` and sends it as OpenRouter's `provider`
request field, but had no way to write the per-model half: model ids contain dots, so
`hermes config set` reads them as path separators, and the `config.set` RPC has a fixed
allow-list. The documented advice was to edit `config.yaml` by hand.

The plugin adds:

- a desktop UI (Settings ▸ Plugins ▸ Provider Routing) that searches OpenRouter's live model
  catalog, lists the real upstream providers for the chosen model with context window and
  input price, and writes an allowlist, a denylist or a per-model sort override;
- a status-bar chip showing how many models are pinned, deep-linking to that page;
- one agent tool, `openrouter_provider_routing` (`list` / `providers` / `set` / `clear`),
  sharing the backend's validation.
