# PM Cockpit — Release Notes

## `v2.5.0` — Objectives, Opportunity-Solution Tree (OST) & Grouped Provenance/Evidence Inspector

**Contract Impact:** `ADDITIVE` (Adds `objectives` array-based collection at `GET /api/collection/objectives` and `POST/PATCH/DELETE /api/collection/objectives/items(/<id>)` with `expectedUpdatedAt` concurrency; no breaking changes to existing collections)

### Summary of Changes
1. **Grouped Provenance + Evidence Inspector (`cockpit-app/src/core/lineage.js`, `cockpit-app/src/ui/lineageTimeline.js`):** (#53; supersedes #52)
   - Replaced the chronological upstream lineage timeline with a two-zone layout: **Provenance** (structural `Objective → Problem/Opportunity → Solution → Intent` spine) and **Evidence** (Discovery grouped risk-first: `Contradicts → Supports → Context`, newest-first inside each group, with `via Problem/Opportunity` attribution).
   - Updated Opportunities/Problems, Solutions (Ideas), and Intents inspectors to render the shared two-zone panel.
   - *(Note: #52 briefly added problem/opportunity plain-text summaries to the prior chronological timeline nodes before #53 replaced that layout.)*
2. **Objectives Collection (`cockpit-app/src/core/contracts.js`, `commandClient.js`, `state.js`, `main.js`, `dev_server.py`):** (#53)
   - Added lightweight `ObjectiveItem` schema (`id`, `title`, `summary`, `keyResults[]`, `linkedProblemIds[]`, `linkedIntentIds[]`, `tags[]`, `createdAt`, `updatedAt`) with single-owner links on `Objective`.
   - Added `cockpit-app/mock-data/objectives.json` seed data aligned with existing mock problems/intents.
3. **Minimalist Objectives & OST Plane (`cockpit-app/src/planes/objectives.js`):** (#53)
   - Added `Objectives` view at the top of the Discovery navigation group with collapsible Objective bands, `340px` `flex-wrap` Problem/Opportunity → Solution branch cards, collapsible orphan trays (`Unassigned to an Objective`, `Intents not linked from any Solution`), a fixed overlay slide-over inspector drawer, and the `View in Tree ↗` bridge across all inspectors.
4. **Jira — Sort Blocked and Flagged Widget by Priority (`cockpit-app/src/planes/jira.js`):** (#51)
   - Sorted the **Blocked and Flagged** widget with `compareEpicsByPriorityAndKey` (priority descending, then issue key).
5. **Roadmap — Enable Vertical Scrolling (`cockpit-app/styles.css`):** (#50)
   - Added `flex-shrink: 0` on `.rm-gantt-wrap` so the Gantt timeline no longer squashes and the roadmap frame scrolls vertically as expected.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- Add `"objectives": []` to `ALLOWED_COLLECTIONS` and allow `"objectives"` in the array-based `/api/collection/<name>/items(/<id>)` CRUD handler (same pattern as `problems` and `ideas`).

---

## `v2.4.1` — This Week Done Filter, Hydration Timestamp Fix, To-Do Truncation & Cache-Control Docs

**Contract Impact:** `NONE` (No changes to collection schemas, `/api/env`, or `/proxy` / Jira adapter interfaces; adds an explicit `Cache-Control: no-store` static response expectation to `PORT_CONTRACT.md` & `CLAUDE.template.md`)

### Summary of Changes
1. **This Week — Current-Week Filter for Done Starred P0 To-Dos (`cockpit-app/src/planes/thisWeek.js`):** (#48)
   - Limited `done` starred P0 to-dos displayed in the This Week widget to the current week (Mon–Sun) using `updatedAt` (falling back to `createdAt`, then `targetDate`).
   - Left open (`todo` / `doing`) starred P0 to-dos unfiltered by date.
2. **To-Dos — Stop Fabricating `createdAt` on Hydration (`cockpit-app/src/planes/todos.js`):** (#48)
   - Updated `normalizeTodoItem()` to default missing `createdAt` to `""` (matching `updatedAt`) instead of `new Date().toISOString()`, preventing legacy dateless done items from appearing as completed today.
3. **This Week — Truncate Long To-Do Text (`cockpit-app/src/planes/thisWeek.js`):** (#48)
   - Truncated displayed to-do text longer than 100 characters with `...` and preserved the full escaped text in a `title` tooltip on hover.
4. **Work Docs — Static Asset Caching Guidance (`docs/work/`):** (#48)
   - Documented the `Cache-Control: no-store` requirement for static responses in `PORT_CONTRACT.md` and `CLAUDE.template.md` to prevent mixed-version ES module errors after `cockpit-app/` drops.

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- None for collection/API schemas. Ensure `server.py` sends `Cache-Control: no-store` on static responses (HTML, JS/ES modules, CSS, JSON) and copy the updated rule into `pm-cockpit-work/CLAUDE.md`.

---

## `v2.4.0` — This Week Dashboard, Editable LLM Prompts, Discovery Redesign & Solutions Rename

**Contract Impact:** `BREAKING` (Removed `operatingFocus` from `intent` collection schema and removed `PATCH /api/collection/intent`; also `ADDITIVE`: added `prompts` singleton collection at `GET/PATCH /api/collection/prompts` and `prefs.discovery: { weeklyTarget, quarterlyTarget }`; deprecated `PATCH /api/collection/discovery` while retaining backward compatibility)

### Summary of Changes
1. **This Week Dashboard as Default View (`cockpit-app/`):** (#38, #46)
   - Added the **This Week** dashboard (`cockpit-app/src/planes/thisWeek.js`) as the default landing view with simplified navbar/headers and a 2-row active widget layout.
   - Highlighted target To-Dos and Discovery backlog items when navigating from This Week, and added a completed check indicator for past meetings.
2. **Removed Current Operating Focus Across All Layers (`cockpit-app/`, `dev_server.py`):** (#37)
   - Removed the `.focus-banner` / `#operating-focus-input` UI strip and associated CSS (`cockpit-app/index.html`, `cockpit-app/styles.css`).
   - Removed `operatingFocus` from `store.state`, `els.focusInput`, `contracts.js`, `navigation.js`, `main.js`, `ideas.js`, `intentStore.js` (`patchOperatingFocus`, import/export normalization), and `cockpit-app/mock-data/intent.json`.
   - Removed `operatingFocus` from `ALLOWED_COLLECTIONS["intent"]` and removed the `PATCH /api/collection/intent` route from `dev_server.py`.
3. **Editable LLM Prompts in Settings (`cockpit-app/src/core/prompts.js`, `cockpit-app/src/ui/promptSettings.js`, `dev_server.py`):** (#34)
   - Extracted all four built-in Gemini prompt templates (`discovery-stream`, `discovery-entry`, `opportunities`, `ideas`) into a pure, unit-testable module with `{{placeholder}}` token rendering and override resolution (byte-for-byte identical output by default).
   - Added a tabbed **LLM Prompts** section under Settings (`#/settings/prompts`) with editable title, monospace markdown textarea, clickable `{{placeholder}}` insertion chips, dirty-tracked **Save Prompt**, and **Reset to default** controls.
   - Added `prompts` singleton collection (`{ updatedAt, templates }`) to `ALLOWED_COLLECTIONS`, `SINGLETON_COLLECTIONS`, and `mock-data/prompts.json`.
4. **Discovery Redesign & Gemini Analysis Flow (`cockpit-app/src/core/state.js`, `cockpit-app/src/core/markdown.js`, `cockpit-app/src/planes/discovery.js`, `dev_server.py`):** (#30, #32, #35, #40)
   - Moved default Discovery cadence targets (`weeklyTarget: 2`, `quarterlyTarget: 25`) from `store.discoveryState` into `prefs.discovery` (`loadViewPrefs`, `applyViewPrefs`, `saveViewPrefs`), returning saved payloads so callers can roll back failed optimistic updates. Kept `PATCH /api/collection/discovery` working as a deprecated route.
   - Aligned `BACKLOG_STATUSES` to `New`, `Needs Scheduling`, `Scheduled`, `Notes Captured`, `Analyzed`, `Deferred`, `Canceled`, `Declined` (default: `"New"`), with terminal statuses `Analyzed`, `Deferred`, `Canceled`, `Declined` and legacy read mapping (`Reached Out` → `Needs Scheduling`, `Completed` → `Analyzed`, `Cancelled` → `Canceled`; unknown → `New`).
   - Added optional plain-text `statusNotes` (`#backlog-form-status-notes`) to `discovery.backlog[]` items and rendered non-empty notes beneath the status pill on backlog cards.
   - Kept `rawNotes` as Markdown via `cockpit-app/src/core/markdown.js` (Markdown ↔ HTML conversion on render/save, preserving `rawHtml` only for pasted `<img data-media-id="...">` elements and legacy fallback).
   - Preserved rich-text HTML in discovery prep notes (#32), replaced the Interview Session problem tags input with an entity typeahead picker, simplified Discovery Upcoming cards to a 5-row layout, and hid Customer Persona for Telemetry and Competitive discovery types (#30).
   - Updated Discovery backlog status on Log Discovery and Ingest, refreshed Discovery links after ingest, retained Gemini summary in Discovery Key Takeaways on ingest, and hid the analysis ingestion UI after an interview is analyzed (#40).
5. **Solutions Plane UI Rename (`cockpit-app/`):** (#33, #40)
   - Renamed user-facing **Ideas** labels, navigation, command palette entries (`Go to Solutions`), page titles, search placeholders, buttons (`+ Add Solution`, `+ Start Solution`), linked sections (`Linked Solutions`, including in Discovery details), lineage badges, empty states, confirm dialogs, default titles, and Gemini export prompt text to **Solutions**.
   - Kept the internal `ideas` collection, `/api/collection/ideas`, `promote-idea`, file names, DOM IDs, and the Intent SDLC stage label **"Ideation"** unchanged.
6. **UI & Editor Enhancements Across To-Dos, Notes, and P&O (`cockpit-app/`):** (#30, #40)
   - Removed persistent `sync-status-badge` from the header, simplified To-Dos status filter, and fixed Notes Backspace on leading bullet.
   - Added headings, underline/strikethrough, auto-link, and paste sanitization to Notes.
   - Unified P&O card and detail headers to `[Customer|Internal] [Problem|Opportunity]`, combined Type and Origin filters, and removed the **Show Addressed** and **Clear Filters** buttons.
7. **Tests, Tooling & CI (`tests/`, `.github/workflows/ci.yml`):** (#31, #36, #39, #41, #43, #44, #45)
   - Eliminated async E2E races (including awaiting `PATCH` responses in To-Dos e2e), expanded the 100% coverage allowlist, and added This Week / Roadmap / Intent E2E specs.
   - Updated CI to run on pull requests and manual dispatch only, stopped tracking `docs/dev-todos.md`, and bumped `@playwright/test` (`1.66.1`) and `typescript` (`7.1.2`).

### Adapter Action Required (`pm-cockpit-work/server.py` & `~/.pm-cockpit/`)
- **Breaking (`intent`):** Update `ALLOWED_COLLECTIONS["intent"]` to `{"updatedAt": "", "intents": []}` (omit `"operatingFocus"`) and remove the `PATCH /api/collection/intent` top-level handler (return `404` like other non-singleton collections).
- **Additive (`prefs` / `discovery`):** Update `ALLOWED_COLLECTIONS["prefs"]` to include `"discovery": {"weeklyTarget": 2, "quarterlyTarget": 25}` and omit `weeklyTarget`/`quarterlyTarget` from `ALLOWED_COLLECTIONS["discovery"]`. `PATCH /api/collection/discovery` may remain temporarily for backward compatibility (marked deprecated in `PORT_CONTRACT.md`).
- **Additive (`prompts`):** Add `"prompts": {"updatedAt": "", "templates": {}}` to `ALLOWED_COLLECTIONS` and `"prompts"` to `SINGLETON_COLLECTIONS` in `pm-cockpit-work/server.py` to persist user-edited prompt templates.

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
