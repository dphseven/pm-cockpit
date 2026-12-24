# PM Cockpit — Release Notes

## `v2.5.0` — Remove Current Operating Focus

**Contract Impact:** `BREAKING` (Removed `operatingFocus` from `intent` collection schema and removed `PATCH /api/collection/intent`)

### Summary of Changes
1. **Removed Current Operating Focus Across All Layers:**
   - Removed the `.focus-banner` / `#operating-focus-input` UI strip and associated CSS (`cockpit-app/index.html`, `cockpit-app/styles.css`).
   - Removed `operatingFocus` from `store.state`, `els.focusInput`, `contracts.js`, `navigation.js`, `main.js`, `ideas.js`, `intentStore.js` (`patchOperatingFocus`, import/export normalization), and `cockpit-app/mock-data/intent.json`.
   - Removed `operatingFocus` from `ALLOWED_COLLECTIONS["intent"]` and removed the `PATCH /api/collection/intent` route from `dev_server.py`.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- Update `ALLOWED_COLLECTIONS["intent"]` to `{"updatedAt": "", "intents": []}` (omit `"operatingFocus"`).
- Remove the `PATCH /api/collection/intent` top-level handler (return `404` like other non-singleton collections).

---

## `v2.4.0` — Editable LLM Prompts, Discovery Cadence Targets & Solutions Rename

**Contract Impact:** `ADDITIVE` (Added `prompts` singleton collection at `GET/PATCH /api/collection/prompts` and `prefs.discovery: { weeklyTarget, quarterlyTarget }`; deprecated `PATCH /api/collection/discovery` while retaining backward compatibility)

### Summary of Changes
1. **Discovery Cadence Targets Moved to `prefs.discovery` (`cockpit-app/src/core/state.js`, `cockpit-app/src/planes/discovery.js`, `dev_server.py`):**
   - Moved default Discovery cadence targets (`weeklyTarget: 2`, `quarterlyTarget: 25`) out of `store.discoveryState` into `prefs.discovery` (`loadViewPrefs`, `applyViewPrefs`, `saveViewPrefs`).
   - `saveViewPrefs()` now returns the saved response payload so callers can roll back optimistic updates on failure.
   - Removed `weeklyTarget` / `quarterlyTarget` from `normalizeDiscoveryState()`, `loadDiscovery()`, default `discovery`, and `mock-data/discovery.json`.
   - Updated metrics rendering and the goal modal to read from `ui.discoveryWeeklyTarget` / `ui.discoveryQuarterlyTarget` and persist edits via `saveViewPrefs()` (`PATCH /api/collection/prefs`).
   - Kept `PATCH /api/collection/discovery` working as a deprecated route so older clients/data do not break.
2. **Extracted Default Prompts (`cockpit-app/src/core/prompts.js`):**
   - Extracted all four built-in Gemini prompt templates (`discovery-stream`, `discovery-entry`, `opportunities`, `ideas`) into a pure, unit-testable module with `{{placeholder}}` token rendering and override resolution.
   - Default output matches previous hardcoded prompts byte-for-byte when no override is configured.
3. **Settings → LLM Prompts (`cockpit-app/src/ui/promptSettings.js`):**
   - Added a tabbed **LLM Prompts** section under Settings (`#/settings/prompts`) with editable title, monospace markdown textarea, clickable `{{placeholder}}` insertion chips, dirty-tracked **Save Prompt**, and **Reset to default** controls.
4. **Backend Collection (`dev_server.py` & `mock-data/prompts.json`):**
   - Added `prompts` singleton collection (`{ updatedAt, templates }`) to `ALLOWED_COLLECTIONS` and `SINGLETON_COLLECTIONS`.
5. **Solutions Plane UI Rename (`cockpit-app/`):**
   - Renamed all user-facing **Ideas** labels, navigation, command palette entries (`Go to Solutions`), page titles, search placeholders, buttons (`+ Add Solution`, `+ Start Solution`), linked sections (`Linked Solutions`), lineage badges (`Solution`, `Missing Solution (...)`), empty states, confirm dialogs, default titles (`Untitled Solution`, `Solution: <problem>`), and Gemini export prompt text to **Solutions** with solution-focused microcopy.
   - Kept the internal `ideas` collection, `/api/collection/ideas`, `promote-idea`, file names, DOM IDs, and the Intent SDLC stage label **"Ideation"** unchanged.
6. **Aligned Discovery Backlog Statuses (`cockpit-app/src/planes/discovery.js`, `index.html`, `styles.css`):**
   - Updated `BACKLOG_STATUSES` to `New`, `Needs Scheduling`, `Scheduled`, `Notes Captured`, `Analyzed`, `Deferred`, `Canceled`, `Declined` (default: `"New"`).
   - Updated terminal statuses (`TERMINAL_BACKLOG_STATUSES`) to `Analyzed`, `Deferred`, `Canceled`, `Declined`; logging a linked Discovery entry transitions the backlog item to `"Analyzed"` with the 1.2s grace-hide.
   - Mapped legacy statuses on read (`Reached Out` → `Needs Scheduling`, `Completed` → `Analyzed`, `Cancelled` → `Canceled`; unknown → `New`).
7. **Discovery Backlog `statusNotes` (`cockpit-app/src/planes/discovery.js`, `index.html`, `styles.css`):**
   - Added optional plain-text `statusNotes` field to `discovery.backlog[]` items (defaults to `""`, trimmed on normalize/save, escaped on render).
   - Added `#backlog-form-status-notes` directly below Status / Target Date in the Add/Edit Interview Session modal and rendered non-empty notes beneath the status pill on backlog cards.
8. **Markdown ↔ HTML Conversion for Discovery Raw Notes (`cockpit-app/src/core/markdown.js`, `cockpit-app/src/planes/discovery.js`):**
   - Kept `rawNotes` as Markdown (single source of truth), converting `rawNotes` → HTML on render and `contentEditable` HTML → Markdown on save instead of stripping HTML with `stripHtml()`.
   - Kept `rawHtml` empty on save unless pasted `<img data-media-id="...">` elements are present, and preserved legacy `rawHtml` fallback when `rawNotes` is empty.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- Update `ALLOWED_COLLECTIONS["prefs"]` to include `"discovery": {"weeklyTarget": 2, "quarterlyTarget": 25}` and omit `weeklyTarget`/`quarterlyTarget` from `ALLOWED_COLLECTIONS["discovery"]`.
- `PATCH /api/collection/discovery` may remain temporarily for backward compatibility (marked deprecated in `PORT_CONTRACT.md`).
- Add `"prompts": {"updatedAt": "", "templates": {}}` to `ALLOWED_COLLECTIONS` and `"prompts"` to `SINGLETON_COLLECTIONS` in `pm-cockpit-work/server.py` to persist user-edited prompt templates.

---

## `v2.3.0` — Analyze with Gemini, Persistent Note Ordering & Layout Polish

**Contract Impact:** `NONE` (No changes to `PORT_CONTRACT.md`, `/api/env`, collection schemas, or `/proxy` / Jira adapter interfaces)

### Summary of Changes
1. **Problems & Opportunities — Analyze with Gemini (`cockpit-app/`):** (#25)
   - Added **Analyze with Gemini** (`#opp-analyze-gemini-btn`) in `cockpit-app/src/planes/opportunities.js` and `cockpit-app/index.html` to format the currently filtered Problems & Opportunities into a structured prompt, copy it to the clipboard, and open Gemini (`https://gemini.google.com/app`).
2. **Notes — Persistent Per-Day Ordering & Rich-Text List Conversion (`cockpit-app/`):** (#24)
   - Persisted per-day meeting note order with midpoint indexing in `cockpit-app/src/planes/notes.js`, including dragging a meeting into the last position.
   - Preserved the rest of the line when converting markdown list prefixes to rich-text lists in `cockpit-app/src/core/richText.js`.
3. **To-Dos — Narrow Viewport Layout (`cockpit-app/`):** (#24)
   - Tightened table column widths and hid the Requestor column below `1100px` in `cockpit-app/styles.css`.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- None.

---

## `v2.2.0` — Rich-Text Editors, Jira `v2-token` Standardization & Adapter PI Calendar

**Contract Impact:** `BREAKING` (Retired `ENV.jira.defaultApiMode` from `GET /api/env`; `v2-token` is the sole Jira auth dialect; added `getPiCalendar(config)` to the Jira adapter interface)

### Summary of Changes
1. **Rich-Text Editors (`cockpit-app/`):**
   - Upgraded Ideas Rationale (`#idea-detail-desc`), Problems & Opportunities Summary (`#opp-form-summary`), Discovery Backlog Prep Notes (`#backlog-form-notes`), and Jira Create Issue Description (`#jira-create-desc`) to `contentEditable` with `attachRichTextBehaviors()` and `sanitizeTodoHtml()`.
   - Added `htmlToJiraWiki(html)` in `jiraAdapter.default.js` to serialize formatted Jira issue descriptions to Jira Wiki Markup for REST API v2.
2. **Jira `v2-token` Standardization:**
   - Removed `v3-cloud` and `v2-sso` auth dialects, `#jira-api-version`, and `#jira-email` from `cockpit-app/`.
3. **Work-Domain PI Calendar (`cockpit-app/`):**
   - Added `getPiCalendar(config = {})` to `cockpit-app/src/integrations/jiraAdapter.default.js` (returns `[]` by default).
   - Updated `loadPiCalendar()` in `cockpit-app/src/main.js` to call `getPiCalendar(store.jiraState)` from the loaded Jira adapter instead of fetching `reference-data/pi-calendar.json`.
   - Removed the hardcoded work-specific `cockpit-app/reference-data/pi-calendar.json`.
4. **Convert to Discovery (`cockpit-app/`):**
   - Added **Convert to Discovery** action for ad-hoc notes (`cockpit-app/src/planes/notes.js`, `cockpit-app/src/planes/discovery.js`) with optional Discovery Backlog linking (`Contract Impact: NONE`).
5. **Jira Priority Icons, Status Pills & Modal Dropdown (`cockpit-app/`):**
   - Added inline SVGs for all 10 Atlassian priority levels (`Blocker`, `Critical`, `Major`, `Highest`, `High`, `Medium`, `Low`, `Lowest`, `Minor`, `Trivial`) to the left of Jira keys and moved status pills to the right across **Current PI Epics**, **Next PI Epics**, **Other Epics**, and **Blocked / Flagged** (`Contract Impact: NONE`).
   - Replaced `#jira-create-priority` with an icon-enabled dropdown containing all 10 Atlassian priorities in the New Story / New Epic modal.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
1. **`server.py`:** Remove `defaultApiMode` from the `GET /api/env` `jira` object (optional; unknown keys are ignored, but clean configs should omit it). No changes required for PI calendar (`/adapters/jiraAdapter.js` and `/proxy` already handle it).
2. **`~/.pm-cockpit/adapters/jiraAdapter.js`:** Implement `export async function getPiCalendar(config)` returning `Array<{ pi, sprint, label, startDate, endDate }>` per `docs/work/PORT_CONTRACT.md` §8.
3. **`~/.pm-cockpit/reference-data/pi-calendar.json`:** Deprecated; no longer read by `cockpit-app/`.

---

## `v2.1.0` — Discovery to Intent Lineage & Atomic Promotion

**Contract Impact:** `ADDITIVE` (New `POST /api/commands/promote-idea` endpoint; additive `promotedAt`, `linkedIntentIds`, `sourceIdeaId`, and `problemIds` fields)

### Summary of Changes
1. **Atomic Promotion Command (`POST /api/commands/promote-idea`):**
   - Replaces disconnected client-side writes when promoting an Idea to an Intent.
   - Atomically creates the `Intent` (`sourceIdeaId`, `problemIds`), transitions the `Idea` (`status: "Promoted"`, `promotedIntentId`, `promotedAt`), and transitions all resolved linked `Problem` records (`status: "Addressed"`, `linkedIntentIds`) while preserving 100% of unknown fields in shared `teamBrainDir` files.
2. **Upstream Lineage Timeline & Active-Queue Filtering (`cockpit-app/`):**
   - Added chronological **Upstream Lineage** (`Discovery → Problem/Opportunity → Idea → Intent`) in Problem, Idea, and Intent detail drawers with clickable zero-write navigation.
   - Default queues hide `Promoted` Ideas and `Addressed` Problems with `Show Promoted (N)` / `Show Addressed (N)` toggles and a `Re-open Problem` action (`Addressed → Validated`).

### Adapter Action Required (`pm-cockpit-work/server.py`)
1. Implement `POST /api/commands/promote-idea` per `docs/work/PORT_CONTRACT.md` §4E and `contract-fixtures/promote-idea.*.json`:
   - Validate `ideaId`, `expectedIdeaUpdatedAt`, `expectedProblemUpdatedAt`, and optional `intent` overrides before writing any file.
   - Enforce optimistic concurrency (`409 CONFLICT` with `entity`, `id`, `currentUpdatedAt`) on both the Idea and every existing linked Problem, and `409 ALREADY_PROMOTED` if the Idea is already promoted.
   - Tolerate dangling `problemIds` (report in `missingProblemIds`) and preserve 100% of unknown fields on `problems` and `ideas` files (with rolling `.bak/` snapshots + atomic replace).
2. Preserve additive fields (`promotedAt`, `linkedIntentIds`, `sourceIdeaId`, `problemIds`) across `GET` and `PATCH` routes.

---

# PM Cockpit — Release Notes (`v2.0.0`)

**Contract Impact:** `BREAKING` (HTTP Command Port v2.0 — Granular `POST`/`PATCH`/`DELETE`, Optimistic Concurrency, Soft-Delete `.trash/`, & Retired `PUT` / `folderSync`)

---

## Summary of Changes
1. **Command-Driven HTTP Port v2.0 (`cockpit-app/`):**
   - Retired whole-collection overwrites (`PUT /api/collection/<name>` and `PUT /api/notes/<slug>`).
   - All domain planes (`todos`, `notes`, `intent`, `discovery`, `problems`, `ideas`, `jira`, `profile`, `prefs`) now use granular `POST`, `PATCH`, and `DELETE` commands via `cockpit-app/src/core/commandClient.js` with runtime contract validation (`cockpit-app/src/core/contracts.js`).
2. **Optimistic Concurrency & Rollback (`expectedUpdatedAt`):**
   - Every `PATCH` sends `expectedUpdatedAt` (ISO-8601 or `""` for legacy un-timestamped records).
   - `POST` (create) and `DELETE` (soft-delete) await server `201` / `200` confirmation before mutating local state.
   - `PATCH` failures (`409 Conflict`, `422`, `5xx`) roll back optimistic UI state and surface a conflict toast (`"Could not save — reload latest state"`).
3. **Hydration Lock, Offline Read-Only Mode & Sync Badge:**
   - Removed `"static"` mode, `folderSync.js`, and all domain `localStorage` fallbacks.
   - If `GET /api/env` or any initial `GET /api/collection/*` or `GET /api/notes` fails, `cockpit-app/` enters `OFFLINE_READONLY` mode (pausing all writes and showing `#offline-readonly-banner`).
   - Added a persistent header sync status badge (`#sync-status-badge`: `Saved`, `Saving…`, `Save Failed (Conflict)`, `Offline / Read-Only`).
4. **Strict Dirty Tracking:**
   - Replaced blind blur/timer saves with explicit dirty tracking (`dirtyTodoIds`, `dirtyNoteIds`, `dirtyIntentIds`, `pendingIdeaSaveId`) so clean blurs and view switches trigger zero write requests.

---

## Adapter Action Required (`pm-cockpit-work/server.py`)
Read `docs/work/PORT_CONTRACT.md` (v2.0) and implement the following in `server.py`:
1. **Bind strictly to `127.0.0.1`** and serve `cockpit-app/`.
2. **Array-Based Collections (`todos`, `problems`, `ideas`):**
   - Implement `POST /api/collection/<name>/items` (`201 Created`, validates required fields, rejects duplicate `id` with `409`, sets `createdAt`/`updatedAt`).
   - Implement `PATCH /api/collection/<name>/items/<id>` (`200 OK`, requires `expectedUpdatedAt` — `400` if omitted, `404` if missing, `409` with `currentUpdatedAt` if stale; non-destructive field merge).
   - Implement `DELETE /api/collection/<name>/items/<id>` (`200 OK`, **soft-delete only** — archive deleted records rather than hard-deleting).
3. **Nested Collections (`discovery`, `intent`):**
   - Implement `POST`/`PATCH`/`DELETE` for `discovery/entries`, `discovery/backlog`, and `intent/items`.
   - Implement `PATCH /api/collection/discovery` (top-level `weeklyTarget`, `quarterlyTarget`) and `PATCH /api/collection/intent` (top-level `operatingFocus`) with `expectedUpdatedAt` (`409` if stale).
4. **Singletons (`profile`, `prefs`, `jira`):**
   - Implement `PATCH /api/collection/<name>` with `expectedUpdatedAt` (`409` if stale) and non-destructive merge.
5. **Markdown Notes (`/api/notes`):**
   - `GET /api/notes` must exclude `.trash/`.
   - `POST /api/notes` (`201 Created`, `409` if `slug` exists, `400` if invalid `slug` or missing `content`).
   - `PATCH /api/notes/<slug>` (`200 OK`, requires `expectedUpdatedAt` -> `409` if stale; rejects blank/whitespace `content` with **`422 Unprocessable Entity`** unless `forceEmpty: true`).
   - `DELETE /api/notes/<slug>` (`200 OK`, **soft-delete**: move `<slug>.md` to `notes/.trash/<slug>.<timestamp>.md`).
6. **Atomic Writes & Backups:**
   - Create a rolling `.bak` snapshot before atomically replacing target files (`temp file` + `fsync` + `os.replace()`).
7. **Verify:** Check `GET /health`, `GET /api/env`, `GET /api/collection/*`, and `POST`/`PATCH`/`DELETE` routes (including `409` conflict and `422` blank-note guard).
