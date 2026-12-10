# PM Cockpit — Agent Guidelines

## Architecture & Zero-Build Constraint
- **Runtime boundary (`cockpit-app/`):** All browser runtime assets (`index.html`, `styles.css`, `app.js`, `reference-data/`, `mock-data/`, `src/`) live inside `cockpit-app/`. Keep `dev_server.py`, `PORT_CONTRACT.md`, `RELEASE_NOTES.md`, `docs/`, `tests/`, and root config files outside `cockpit-app/`.
- **No build step:** The app runs directly as native browser ES modules (`cockpit-app/src/main.js`) loaded via the [cockpit-app/app.js](cockpit-app/app.js) shim. Do not introduce a bundler or transpiler unless explicitly requested.
- **Entrypoint:** Keep [cockpit-app/app.js](cockpit-app/app.js) as the `<script defer src="app.js">` entrypoint for [cockpit-app/index.html](cockpit-app/index.html).

## Module Layering (`cockpit-app/src/`)
Maintain strict unidirectional dependencies to avoid circular imports:
1. `cockpit-app/src/core/` — State & hydration lock (`state.js`), host env (`env.js`), runtime contracts (`contracts.js`), HTTP Command Client (`commandClient.js`), resilient adapter loader (`adapterLoader.js`), pure utilities (`utils.js`, `span.js`), storage/media (`idb.js`, `media.js`, `richText.js`, `confirmModal.js`). **Never** import from `integrations/`, `ui/`, or `planes/`.
2. `cockpit-app/src/integrations/` — Built-in default adapters (e.g. `jiraAdapter.default.js`). May import from `core/`, **never** from `ui/` or `planes/`.
3. `cockpit-app/src/ui/` — Cross-plane shell (`navigation.js`, `commandPalette.js`). Uses hook registration (`registerNavigationHooks`, `registerCommandActions`) instead of importing `planes/`.
4. `cockpit-app/src/planes/` — Domain views (`intent/`, `roadmap.js`, `todos.js`, `notes.js`, `discovery.js`, `opportunities.js`, `ideas.js`, `jira.js`). Each plane owns its DOM rendering and `bind*Events()`.
5. `cockpit-app/src/main.js` — The single composition root that loads `/api/env`, loads the Jira adapter, hydrates stores via `/api/collection/*` & `/api/notes`, wires cross-module hooks, binds events, and calls `init()`.

## HTTP Command Port v2.0 & External Jira Overrides
- **HTTP Command Port v2.0:** `cockpit-app/` boots via `GET /api/env` and hydrates via `GET /api/collection/<name>` and `GET /api/notes(/<slug>)`. All writes go exclusively through `commandClient` ([cockpit-app/src/core/commandClient.js](cockpit-app/src/core/commandClient.js)) using granular `POST`/`PATCH`/`DELETE` routes validated by [cockpit-app/src/core/contracts.js](cockpit-app/src/core/contracts.js) with `expectedUpdatedAt` concurrency. See [docs/work/PORT_CONTRACT.md](docs/work/PORT_CONTRACT.md).
- **Hydration lock & no domain `localStorage`:** All writes are blocked until `bootState === "READY"`. Never read or write domain data in `localStorage`, and never call `fetch()` directly from `planes/` or `ui/` (enforced by `tests/unit/architecture.test.mjs`).
- **Runtime adapter loading:** `cockpit-app/src/planes/jira.js`, `cockpit-app/src/main.js`, `cockpit-app/src/planes/intent/intentInspector.js`, and `cockpit-app/src/planes/roadmap.js` load the Jira adapter via `loadJiraAdapter()` ([cockpit-app/src/core/adapterLoader.js](cockpit-app/src/core/adapterLoader.js)), which initializes `window.CockpitCore` (`{ ENV, normalizeSpanInput }`) before importing `/adapters/jiraAdapter.js` and falls back cleanly (whole-module or per-method) to `cockpit-app/src/integrations/jiraAdapter.default.js` if the custom adapter fails or omits methods.
- **External override path:** `dev_server.py` (at home) and `server.py` (at work) resolve `GET /adapters/<filename>` from `$COCKPIT_HOME/adapters/<filename>` (default `~/.pm-cockpit/adapters/<filename>`) first, falling back to `cockpit-app/src/integrations/<stem>.default.js`. External adapters should read `window.CockpitCore` rather than importing `../src/core/*` relative paths, and work-specific Jira customizations should be placed in `~/.pm-cockpit/adapters/jiraAdapter.js` (following [cockpit-app/src/integrations/jiraAdapter.default.js](cockpit-app/src/integrations/jiraAdapter.default.js)) rather than editing files inside `cockpit-app/`.
- **Single change-point:** All user- or org-specific Jira behavior (transport/`ENV.jira` or `/proxy` via `X-Jira-Target`, auth dialects `v3-cloud` / `v2-token` / cookie, REST endpoints, custom field & PI/span extraction, payload normalization) lives in the Jira adapter.
- [cockpit-app/src/planes/jira.js](cockpit-app/src/planes/jira.js), `intent/`, and `roadmap.js` must only consume the normalized `JiraIssue` shape (`{ key, summary, type, status, statusCategory, assignee, priority, start, end, url }`) and `getIssueBrowseUrl()`.

## Home vs. Work Deployment Model
- **Home (source of truth):** Core UI, state, and default adapters are built and tested inside `cockpit-app/` using `dev_server.py` + Node/Playwright (`npm test`).
- **Work (zero-touch black box):** `cockpit-app/` and `docs/work/` (`PORT_CONTRACT.md`, `RELEASE_NOTES.md`, `CLAUDE.template.md`) are dropped into `pm-cockpit-work/`. Permanent work files (`CLAUDE.md`, `cockpit.config.json`, `server.py`) live outside `cockpit-app/` so updates never overwrite them.
- **Keep `PORT_CONTRACT.md` & `RELEASE_NOTES.md` in sync:** Whenever you add, rename, or change collection item fields, status enums, `/api/env` shape, or `/proxy` / adapter transport behavior in `cockpit-app/`, update both `docs/work/PORT_CONTRACT.md` and `docs/work/RELEASE_NOTES.md` (and root copies if present) with `Contract Impact` (`NONE`, `ADDITIVE`, or `BREAKING`) and `server.py` adapter actions.
- **Work overrides (`$COCKPIT_HOME`, default `~/.pm-cockpit/`):** Place company-specific customizations in `~/.pm-cockpit/adapters/jiraAdapter.js` and `~/.pm-cockpit/reference-data/pi-calendar.json` so `cockpit-app/` updates never overwrite them.
- **Enterprise server config:** `dev_server.py` / work `server.py` expose `/proxy` (forwarding requests with the `X-Jira-Target` header, plus `POST /proxy` JSON `{ url, method, headers, body }` fallback), load Windows `ROOT`/`CA` cert stores automatically, and honor `COCKPIT_CA_BUNDLE` / `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, `COCKPIT_DIRECT_PROXY=1`, and `PORT`—use env vars rather than patching `cockpit-app/`.

## Safety & State Conventions
- **HTML & URLs**: Always sanitize `contentEditable` HTML with `sanitizeTodoHtml()` ([cockpit-app/src/core/richText.js](cockpit-app/src/core/richText.js)), escape dynamic text with `escapeHtml()`, and validate external links with `isSafeUrl()` ([cockpit-app/src/core/utils.js](cockpit-app/src/core/utils.js)).
- **Strict dirty tracking (no blind saves):** Track dirty records explicitly (`dirtyIds` / `isDirty`). `flushPendingIntentSave()`, `flushPendingNoteSave()`, and `flushPendingIdeaSave()` must only issue `PATCH` requests when the active record is actually dirty—clean blurs and view switches must trigger zero network requests.
- **Static typing & contracts:** New/modified `src/core/` modules must include `// @ts-check` + JSDoc (`npm run typecheck`), `contracts.js` validation on new/modified endpoints, and an **Edge-Case Matrix** in every non-trivial PR description.
- **File-local notes**: Read the `@fileoverview` header at the top of any module before making non-trivial edits.

## Verification
- Run `npm run test:coverage` (100% lines & branches across unit-testable `src/core/` modules), `npm run test:python`, and `npm test` (`typecheck` + `test:unit` + `test:e2e`) after changes.
