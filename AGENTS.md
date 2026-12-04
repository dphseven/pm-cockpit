# PM Cockpit — Agent Guidelines

## Architecture & Zero-Build Constraint
- **Runtime boundary (`app/`)**: All browser runtime assets (`index.html`, `styles.css`, `app.js`, `reference-data/`, `src/`, `server.py`) live inside `app/`. Keep `docs/`, `tests/`, and root config files outside `app/`.
- **No build step**: The app runs directly as native browser ES modules (`app/src/main.js`) loaded via the backward-compatible [app/app.js](app/app.js) shim. Do not introduce a bundler or transpiler unless explicitly requested.
- **Wrapper compatibility**: Keep [app/app.js](app/app.js) as the `<script defer src="app.js">` entrypoint so [app/index.html](app/index.html) and external wrapper hosts (which inject `window.CockpitEnv` and load `../app.js`) continue to work.

## Module Layering (`app/src/`)
Maintain strict unidirectional dependencies to avoid circular imports:
1. `app/src/core/` — State (`state.js`), host env (`env.js`), resilient adapter loader (`adapterLoader.js`), pure utilities (`utils.js`, `span.js`), storage/media (`idb.js`, `folderSync.js`, `media.js`, `richText.js`). **Never** import from `integrations/`, `ui/`, or `planes/`.
2. `app/src/integrations/` — Built-in default adapters (e.g. `jiraAdapter.default.js`). May import from `core/`, **never** from `ui/` or `planes/`.
3. `app/src/ui/` — Cross-plane shell (`navigation.js`, `commandPalette.js`). Uses hook registration (`registerNavigationHooks`, `registerCommandActions`) instead of importing `planes/`.
4. `app/src/planes/` — Domain views (`intent/`, `roadmap.js`, `todos.js`, `notes.js`, `jira.js`). Each plane owns its DOM rendering and `bind*Events()`.
5. `app/src/main.js` — The single composition root that wires cross-module hooks, hydrates stores, binds events, and calls `init()`.

## Jira Integration Boundary & External Overrides
- **Runtime adapter loading**: `app/src/planes/jira.js`, `app/src/main.js`, `app/src/planes/intent/intentInspector.js`, and `app/src/planes/roadmap.js` load the Jira adapter via `loadJiraAdapter()` ([app/src/core/adapterLoader.js](app/src/core/adapterLoader.js)), which initializes `window.CockpitCore` (`{ ENV, normalizeSpanInput }`) before importing `/adapters/jiraAdapter.js` and falls back cleanly (whole-module or per-method) to `app/src/integrations/jiraAdapter.default.js` if the custom adapter fails or omits methods.
- **External override path**: `app/server.py` (and `tests/static-server.mjs`) resolves `GET /adapters/<filename>` from `$COCKPIT_HOME/adapters/<filename>` (default `~/.pm-cockpit/adapters/<filename>`) first, falling back to `app/src/integrations/<stem>.default.js`. External adapters should read `window.CockpitCore` rather than importing `../src/core/*` relative paths, and work-specific Jira customizations should be placed in `~/.pm-cockpit/adapters/jiraAdapter.js` (following [app/src/integrations/jiraAdapter.default.js](app/src/integrations/jiraAdapter.default.js)) rather than editing files inside `app/`.
- **Single change-point**: All user- or org-specific Jira behavior (transport/`ENV.jira` or `POST /proxy`, auth dialects `v3-cloud` / `v2-token` / cookie, REST endpoints, custom field & PI/span extraction, payload normalization) lives in the Jira adapter.
- [app/src/planes/jira.js](app/src/planes/jira.js), `intent/`, and `roadmap.js` must only consume the normalized `JiraIssue` shape (`{ key, summary, type, status, statusCategory, assignee, priority, start, end, url }`) and `getIssueBrowseUrl()`.

## Home vs. Work Deployment Model
- **Home (source of truth):** Core UI, state, and default adapters are built and tested inside `app/` using Node/Playwright (`npm test`).
- **Work (locked-down Windows, Python-only):** `tests/`, `package.json`, and `playwright.config.mjs` are deleted, and `app/` is wiped and replaced on updates from home. Treat `app/` as read-only on work machines.
- **Work overrides (`$COCKPIT_HOME`, default `~/.pm-cockpit/`):** Place company-specific customizations in `~/.pm-cockpit/adapters/jiraAdapter.js` and `~/.pm-cockpit/reference-data/pi-calendar.json` so `app/` updates never overwrite them.
- **Urgent work fixes inside `app/`:** If an urgent bug fix or feature must be patched inside `app/` on a work machine, log it immediately in `~/.pm-cockpit/work-patches.md` (`Status: pending-home-port`, files touched, root cause, fix summary, and home follow-up) so it isn't lost when `app/` is replaced and can be cleanly ported and tested at home.
- **Enterprise server config:** `app/server.py` exposes `POST /proxy` (JSON `{ url, method, headers, body }`), loads Windows `ROOT`/`CA` cert stores automatically, and honors `COCKPIT_CA_BUNDLE` / `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, `COCKPIT_DIRECT_PROXY=1`, and `PORT`—use env vars rather than patching `server.py`.

## Safety & State Conventions
- **HTML & URLs**: Always sanitize `contentEditable` HTML with `sanitizeTodoHtml()` ([app/src/core/richText.js](app/src/core/richText.js)), escape dynamic text with `escapeHtml()`, and validate external links with `isSafeUrl()` ([app/src/core/utils.js](app/src/core/utils.js)).
- **Autosave flushing**: Call `flushPendingIntentSave()` / `flushPendingNoteSave()` before switching selected items, views, or rescheduling notes.
- **File-local notes**: Read the `@fileoverview` header at the top of any module before making non-trivial edits.

## Verification
- Run `npm test` (unit tests + Playwright E2E) or `npm run test:smoke` after changes to verify standalone boot, navigation, To-Dos/Notes persistence, and `CockpitEnv` wrapper mode.
- **Work Machine (Python-only):** On locked-down work machines where `tests/`, `package.json`, and `playwright.config.mjs` are deleted, verification is Python/runtime-only (`python app/server.py` + `GET /health`). All company-specific customizations must go into `~/.pm-cockpit/adapters/` (or `~/.pm-cockpit/reference-data/`), never inside `app/`.
