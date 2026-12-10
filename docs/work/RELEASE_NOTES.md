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
