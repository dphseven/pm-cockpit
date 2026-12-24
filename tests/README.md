# Test Ownership & Coverage Strategy

PM Cockpit uses a **tiered testing pyramid**:

1. **Strict 100% unit coverage (`npm run test:coverage`)** for pure/DOM-light logic, contracts, adapters, and selectors (`src/core/**` excluding `richText.js`/`media.js`, plus allowlisted modules `thisWeek.js`, `lineageTimeline.js`, and `jiraAdapter.default.js`).
2. **Playwright E2E (`npm run test:e2e`)** for DOM-heavy planes, cross-plane navigation, persistence across reloads, conflict/error handling, and rich-text workflows.

## Plane Ownership Matrix

| Plane / Area | Unit Tests (`tests/unit/`) | E2E Specs (`tests/smoke.spec.mjs`, `tests/e2e/`) |
| --- | --- | --- |
| **Core (`src/core/`)** | `adapterLoader`, `commandClient`, `confirmModal`, `contracts`, `env`, `idb`, `lineage`, `markdown`, `prompts`, `span`, `state`, `utils` (100% gated) | `richtext.spec.mjs`, `advanced-workflows.spec.mjs` (`richText.js`, `media.js`) |
| **Jira Adapter (`src/integrations/`)** | `jiraAdapter.test.mjs` (100% gated) | `planes.spec.mjs`, `jira-modals.spec.mjs` |
| **This Week (`src/planes/thisWeek.js`)** | `thisWeek.test.mjs` (100% gated) | `smoke.spec.mjs`, `this-week.spec.mjs` |
| **Lineage Timeline (`src/ui/lineageTimeline.js`)** | `lineageTimeline.test.mjs` (100% gated) | `lineage-promotion.spec.mjs` |
| **To-Dos (`src/planes/todos.js`)** | — | `smoke.spec.mjs`, `todos-notes-sync.spec.mjs`, `hardening.spec.mjs`, `richtext.spec.mjs` |
| **Notes (`src/planes/notes.js`)** | — | `smoke.spec.mjs`, `todos-notes-sync.spec.mjs`, `advanced-workflows.spec.mjs`, `planes.spec.mjs`, `hardening.spec.mjs` |
| **Discovery (`src/planes/discovery.js`)** | `discovery.test.mjs`, `discoveryAnalysis.test.mjs` | `discovery.spec.mjs` |
| **Problems & Opportunities (`src/planes/opportunities.js`)** | `opportunities.test.mjs` | `smoke.spec.mjs`, `lineage-promotion.spec.mjs` |
| **Ideas / Solutions (`src/planes/ideas.js`)** | `ideas.test.mjs` | `smoke.spec.mjs`, `lineage-promotion.spec.mjs` |
| **Intent (`src/planes/intent/`)** | — | `smoke.spec.mjs`, `planes.spec.mjs`, `advanced-workflows.spec.mjs`, `hardening.spec.mjs` |
| **Roadmap (`src/planes/roadmap.js`)** | — | `smoke.spec.mjs`, `planes.spec.mjs`, `roadmap.spec.mjs` |
| **Shell / Navigation / Command Palette** | `architecture.test.mjs`, `compliance.test.mjs` | `smoke.spec.mjs`, `planes.spec.mjs`, `todos-notes-sync.spec.mjs` |
| **Python Server (`dev_server.py`)** | `tests/python/test_dev_server_v2.py` (`npm run test:python`) | Exercised by all HTTP Port E2E tests |

## Adding New Modules
- Put non-DOM logic (filters, sorters, date math, normalization, formatters) in pure exported helpers and add the module to the `test:coverage` allowlist in `package.json`.
- Add at least one focused E2E flow in `tests/e2e/` whenever introducing or significantly changing a plane.
