# PM Cockpit — Agent Guidelines

## Architecture & Zero-Build Constraint
- **No build step**: The app runs directly as native browser ES modules (`src/main.js`) loaded via the backward-compatible [app.js](app.js) shim. Do not introduce a bundler or transpiler unless explicitly requested.
- **Wrapper compatibility**: Keep [app.js](app.js) as the `<script defer src="app.js">` entrypoint so [index.html](index.html) and external wrapper hosts (which inject `window.CockpitEnv` and load `../app.js`) continue to work.

## Module Layering (`src/`)
Maintain strict unidirectional dependencies to avoid circular imports:
1. `src/core/` — State (`state.js`), host env (`env.js`), pure utilities (`utils.js`, `span.js`), storage/media (`idb.js`, `folderSync.js`, `media.js`, `richText.js`). **Never** import from `integrations/`, `ui/`, or `planes/`.
2. `src/integrations/` — External system adapters. May import from `core/`, **never** from `ui/` or `planes/`.
3. `src/ui/` — Cross-plane shell (`navigation.js`, `commandPalette.js`). Uses hook registration (`registerNavigationHooks`, `registerCommandActions`) instead of importing `planes/`.
4. `src/planes/` — Domain views (`intent/`, `roadmap.js`, `todos.js`, `notes.js`, `jira.js`). Each plane owns its DOM rendering and `bind*Events()`.
5. `src/main.js` — The single composition root that wires cross-module hooks, hydrates stores, binds events, and calls `init()`.

## Jira Integration Boundary
- **Single change-point**: All user- or org-specific Jira behavior (transport/`ENV.jira`, auth dialects `v3-cloud` / `v2-token` / cookie, REST endpoints, custom field & PI/span extraction, payload normalization) lives in [src/integrations/jiraAdapter.js](src/integrations/jiraAdapter.js).
- [src/planes/jira.js](src/planes/jira.js), `intent/`, and `roadmap.js` must only consume the normalized `JiraIssue` shape (`{ key, summary, type, status, statusCategory, assignee, priority, start, end, url }`) and `getIssueBrowseUrl()`.

## Safety & State Conventions
- **HTML & URLs**: Always sanitize `contentEditable` HTML with `sanitizeTodoHtml()` ([src/core/richText.js](src/core/richText.js)), escape dynamic text with `escapeHtml()`, and validate external links with `isSafeUrl()` ([src/core/utils.js](src/core/utils.js)).
- **Autosave flushing**: Call `flushPendingIntentSave()` / `flushPendingNoteSave()` before switching selected items, views, or rescheduling notes.
- **File-local notes**: Read the `@fileoverview` header at the top of any module before making non-trivial edits.

## Verification
- Run `npm run test:smoke` (`playwright test`) after changes to verify standalone boot, navigation, To-Dos/Notes persistence, and `CockpitEnv` wrapper mode.
