# PM Cockpit — HTTP Command Port Contract (`v2.0`)

> **Audience:** Backend Adapter maintainers & AI agents (`pm-cockpit-work/server.py`, `dev_server.py`).
> `cockpit-app/` is a zero-build frontend black box that communicates exclusively over this HTTP contract.

---

## 1. Core Invariants

1. **No Whole-Collection Overwrites:** `PUT /api/collection/<name>` and `PUT /api/notes/<slug>` are retired. All mutations use explicit `POST`, `PATCH`, or `DELETE` commands.
2. **Optimistic Concurrency (`expectedUpdatedAt`):** Every `PATCH` request must include `expectedUpdatedAt` (string, ISO-8601 or `""` for legacy un-timestamped records). If the authoritative record on disk has a different `updatedAt`, the server rejects the write with **`409 Conflict`** (`{ "error": "...", "code": "CONFLICT", "currentUpdatedAt": "..." }`).
3. **Non-Destructive `PATCH` Semantics:** `PATCH` applies only the fields present in the request body and preserves any omitted or server-owned fields on disk.
4. **Soft-Delete Only:** `DELETE` requests represent explicit user-initiated removal. The server must archive deleted records (e.g., `.trash/` folder or `deletedAt` filtered out of `GET`) and never perform destructive hard deletes (`rm`).
5. **Blank-Content Guard:** `PATCH /api/notes/<slug>` rejects empty/whitespace-only `content` with **`422 Unprocessable Entity`** unless `forceEmpty: true` is explicitly sent.
6. **Atomic Writes & Backups:** Every write creates a backup snapshot (e.g., `.bak/`) before atomically replacing the target file (`temp file` + `fsync` + `replace`).
7. **No Offline Shadow Datastore:** If `GET /api/env` or initial `GET` hydration fails, `cockpit-app/` enters **Read-Only / Offline** mode rather than falling back to `localStorage`.
8. **No Static Asset Caching (`Cache-Control: no-store`):** Servers (`dev_server.py`, `server.py`) must send `Cache-Control: no-store` on static responses (especially unbundled ES modules under `src/`, `app.js`, `index.html`, and `styles.css`) to prevent cross-version module skew (e.g., `does not provide an export named ...`) after `cockpit-app/` drops.

---

## 2. Environment & Health Endpoints

### `GET /health`
- **Response `200 OK` (`application/json`):**
  ```json
  { "status": "ok", "app": "pm-cockpit" }
  ```

### `GET /api/env`
- **Response `200 OK` (`application/json`):**
  ```json
  {
    "mode": "standalone",
    "envLabel": "",
    "jira": {
      "defaultBaseUrl": "",
      "defaultJql": ""
    },
    "capabilities": {
      "folderSync": false,
      "jiraSync": true
    }
  }
  ```

---

## 3. Collection Read Endpoints (`GET /api/collection/<name>`)

Returns `200 OK` with the canonical JSON payload for `<name>` (or canonical empty default if not yet created). Returns `404` for unknown collection names.

| Collection `<name>` | Form | Storage Location (Work) | Canonical JSON Shape |
| :--- | :--- | :--- | :--- |
| `todos` | Array-based | `personalDataDir` | `TodoItem[]` |
| `problems` | Array-based | `teamBrainDir` | `ProblemItem[]` |
| `ideas` | Array-based | `personalDataDir` | `IdeaItem[]` |
| `objectives` | Array-based | `personalDataDir` | `ObjectiveItem[]` |
| `discovery` | Nested | `teamBrainDir` | `{ updatedAt, entries: [], backlog: [] }` |
| `intent` | Nested | `personalDataDir` | `{ updatedAt, intents: [] }` |
| `profile` | Singleton | `personalDataDir` | `{ name, sprintEndDate, team, updatedAt }` |
| `prefs` | Singleton | `personalDataDir` | `{ intentCompact, intentGroupByProduct, intentGroupByStage, roadmapCompressed, roadmapShowDone, roadmapGroupByProduct, todoSortMode, discovery: { weeklyTarget, quarterlyTarget }, updatedAt }` |
| `prompts` | Singleton | `personalDataDir` | `{ updatedAt, templates: { [promptId]: { title?, body? } } }` |
| `jira` | Singleton | `personalDataDir` | `{ config, issues, lastSyncedAt, syncSource, updatedAt }` |

---

## 4. Granular Collection Command Endpoints

### A. Array-Based Collections (`todos`, `problems`, `ideas`, `objectives`)
- **`POST /api/collection/<name>/items`**
  - Validates required fields (`text` for `todos`; `title` for `problems`/`ideas`/`objectives`).
  - Assigns `id` (if omitted) or rejects duplicate `id` with `409 Conflict`.
  - Sets `createdAt` and `updatedAt` (UTC ISO-8601).
  - Returns **`201 Created`** with the created item object.
- **`PATCH /api/collection/<name>/items/<id>`**
  - Requires `expectedUpdatedAt` in body (`400` if omitted, `404` if `<id>` not found, `409` if stale).
  - Merges provided fields onto the existing item, sets new `updatedAt`.
  - Returns **`200 OK`** with the updated item object.
- **`DELETE /api/collection/<name>/items/<id>`**
  - Soft-deletes the item (`404` if `<id>` not found).
  - Returns **`200 OK`** (`{ "deleted": true, "id": "<id>" }`).

### B. Nested Collection: `discovery`
- **Entries (`discovery.entries[]`):**
  - `POST /api/collection/discovery/entries` → `201 Created` (requires `title`, `date`)
  - `PATCH /api/collection/discovery/entries/<id>` → `200 OK` (requires `expectedUpdatedAt`)
  - `DELETE /api/collection/discovery/entries/<id>` → `200 OK` (soft-delete)
- **Backlog (`discovery.backlog[]`):**
  - `POST /api/collection/discovery/backlog` → `201 Created` (requires `title`)
  - `PATCH /api/collection/discovery/backlog/<id>` → `200 OK` (requires `expectedUpdatedAt`)
  - `DELETE /api/collection/discovery/backlog/<id>` → `200 OK` (soft-delete)
- **Top-Level Targets (Deprecated):**
  - `PATCH /api/collection/discovery` → `200 OK` (deprecated: discovery cadence targets moved to `prefs.discovery` (`{ weeklyTarget, quarterlyTarget }`) and are now saved via `PATCH /api/collection/prefs`. Still supported temporarily for backward compatibility; updates `weeklyTarget`, `quarterlyTarget`, requires `expectedUpdatedAt`, returns updated `{ weeklyTarget, quarterlyTarget, updatedAt }`).

### C. Nested Collection: `intent`
- **Items (`intent.intents[]`):**
  - `POST /api/collection/intent/items` → `201 Created` (requires `title`)
  - `PATCH /api/collection/intent/items/<id>` → `200 OK` (requires `expectedUpdatedAt`)
  - `DELETE /api/collection/intent/items/<id>` → `200 OK` (soft-delete)

### D. Singletons (`profile`, `prefs`, `prompts`, `jira`)
- **`PATCH /api/collection/<name>`** (`profile`, `prefs`, `prompts`, `jira`)
  - Requires `expectedUpdatedAt` (`409` if stale).
  - Merges provided fields onto the existing singleton, sets new `updatedAt`.
  - Returns **`200 OK`** with the updated singleton object.

### E. Atomic Domain Commands (`POST /api/commands/promote-idea`)
Executes Idea-to-Intent promotion atomically under the server data lock (`DATA_LOCK`) so `intent`, `ideas`, and `problems` never drift into partial state.
- **Request (`application/json`):**
  ```json
  {
    "ideaId": "idea-sample-1",
    "expectedIdeaUpdatedAt": "2026-12-04T09:00:00.000Z",
    "expectedProblemUpdatedAt": {
      "prob-sample-1": "2026-12-03T15:05:00.000Z"
    },
    "intent": {
      "title": "Interactive role-permission preview matrix",
      "why": "Show a side-by-side capability matrix before confirming an invite.",
      "team": "Activation",
      "status": "not-started"
    }
  }
  ```
  - `ideaId` *(required)*: non-empty string matching `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$`.
  - `expectedIdeaUpdatedAt` *(required)*: string (ISO-8601 or `""` for legacy un-timestamped records).
  - `expectedProblemUpdatedAt` *(required)*: plain object mapping each linked `problemId` → expected `updatedAt` string (`{}` when the Idea has 0 linked Problems).
  - `intent` *(optional)*: partial Intent field overrides (`id`, `title`, `why`, `team`, `status`, `start`, `end`, `sdlcStage`, `product`, `engLead`, `scope`, `waitingOn`, `docs`, `epics`). Defaults `title` from `idea.title`, `why` from `idea.description`, `status` to `"not-started"`, and always sets `sourceIdeaId: idea.id` and deduplicated `problemIds: [...idea.problemIds]`.
- **Execution Invariants (all validated before any file write):**
  1. Missing/malformed JSON, invalid `ideaId`, non-string `expectedIdeaUpdatedAt`, non-object `expectedProblemUpdatedAt` (or non-string map values), non-object `intent`, invalid `intent.id`, or empty resolved `intent.title` → **`400 BAD_REQUEST`**.
  2. `ideaId` not found in `ideas` → **`404 NOT_FOUND`**.
  3. `idea.updatedAt !== expectedIdeaUpdatedAt` → **`409 CONFLICT`** (`{ "error", "code": "CONFLICT", "entity": "idea", "id", "currentUpdatedAt" }`).
  4. `idea.status === "Promoted"` or non-empty `idea.promotedIntentId` → **`409 CONFLICT`** (`{ "error", "code": "ALREADY_PROMOTED", "entity": "idea", "id", "promotedIntentId", "currentUpdatedAt" }`).
  5. Explicit `intent.id` already exists in `intent.intents` → **`409 CONFLICT`** (`{ "error", "code": "CONFLICT", "entity": "intent", "id" }`).
  6. For each deduplicated `problemId` in `idea.problemIds`:
     - If absent on disk (dangling ID): append to `missingProblemIds` without blocking promotion.
     - If present on disk: require `expectedProblemUpdatedAt[problemId] === (problem.updatedAt || "")`; missing key or mismatch → **`409 CONFLICT`** (`{ "error", "code": "CONFLICT", "entity": "problem", "id", "currentUpdatedAt" }`) with zero writes to disk.
  7. Commit with a single shared UTC ISO-8601 timestamp `ts`:
     - Append Intent to `intent.json` (preserving existing records).
     - Update Idea in `ideas.json`: `status: "Promoted"`, `promotedIntentId`, `promotedAt: ts`, `updatedAt: ts` (preserving all unknown fields).
     - Update each resolved Problem in `problems.json`: `status: "Addressed"`, append `intent.id` to deduplicated `linkedIntentIds`, `updatedAt: ts` (**preserving 100% of existing/unknown fields** authored outside PM Cockpit). Skip rewriting `problems.json` when `updatedProblems` is empty.
     - Persist modified files with rolling `.bak/` snapshots + atomic replacement (`temp file` + `fsync` + `replace`).
- **Response `201 Created` (`application/json`):**
  ```json
  {
    "intent": { "id": "int-...", "title": "...", "sourceIdeaId": "idea-sample-1", "problemIds": ["prob-sample-1"], "createdAt": "...", "updatedAt": "..." },
    "idea": { "id": "idea-sample-1", "status": "Promoted", "promotedIntentId": "int-...", "promotedAt": "...", "updatedAt": "..." },
    "updatedProblems": [ { "id": "prob-sample-1", "status": "Addressed", "linkedIntentIds": ["int-..."], "updatedAt": "..." } ],
    "missingProblemIds": []
  }
  ```

---

## 5. Collection Item Schemas

- **`todos[]`:** Required `id`, `text`. Optional `html` (sanitized), `done` (boolean), `starred` (boolean), `priority` (`"P0" | "P1" | "P2" | "someday" | "none"`), `targetDate` (`YYYY-MM-DD`), `sourceNoteId`, `sourceNoteTitle`, `createdAt`, `updatedAt`.
- **`problems[]`:** Required `id`, `title`. Optional `summary`, `type` (`"Problem" | "Opportunity"`), `origin` (`"Customer Discovery" | "Internal Stakeholder"`), `source`, `status` (`"New" | "Validated" | "Addressed" | "Parked"`), `linkedDiscovery` (`Array<{ discoveryId, relation: "supports" | "contradicts", note }>`), `linkedIntentIds` (`string[]`), `tags` (`string[]`), `createdAt`, `updatedAt`.
- **`ideas[]`:** Required `id`, `title`. Optional `description`, `status` (`"New" | "Exploring" | "Ready" | "Promoted" | "Archived"`), `problemIds` (`string[]`), `tags` (`string[]`), `promotedIntentId`, `promotedAt`, `createdAt`, `updatedAt`.
- **`discovery.entries[]`:** Required `id`, `title`, `date` (`YYYY-MM-DD`). Optional `persona`, `type`, `pm`, `summary`, `rawNotes` (Markdown `string`, converted to/from HTML at the editor boundary), `rawHtml` (legacy/image-fallback only), `linkedProblems` (`string[]`), `tags` (`string[]`), `backlogId`, `sourceNoteId`, `createdAt`, `updatedAt`.
- **`discovery.backlog[]`:** Required `id`, `title`. Optional `topic`, `persona`, `type`, `pm`, `status` (`"New" | "Needs Scheduling" | "Scheduled" | "Notes Captured" | "Analyzed" | "Deferred" | "Canceled" | "Declined"`), `statusNotes` (`string`), `scheduledDate`, `notes`, `linkedProblems` (`string[]`), `discoveryId`, `noteId`, `createdAt`, `updatedAt`.
- **`intent.intents[]`:** Required `id`, `title`. Optional `start`, `end`, `sdlcStage`, `status`, `product`, `team`, `engLead`, `why`, `scope`, `waitingOn`, `docs` (`Array<{ name, url }>`), `epics` (`Array<string | { key, summary }>`), `sourceIdeaId` (`string`), `problemIds` (`string[]`), `createdAt`, `updatedAt`.

---

## 6. Markdown Notes Endpoints (`/api/notes`)

- **`GET /api/notes`** → `200 OK`: `[{ "slug", "title", "updatedAt" }]` (excludes `.trash/`).
- **`GET /api/notes/<slug>`** → `200 OK`: `{ "slug", "title", "content", "updatedAt" }` (`404` if missing).
- **`POST /api/notes`**
  - Body: `{ "slug"?, "title"?, "content" }` (`409` if `slug` already exists; `400` if invalid `slug` or missing `content`).
  - Returns **`201 Created`**: `{ "slug", "title", "content", "updatedAt" }`.
- **`PATCH /api/notes/<slug>`**
  - Body: `{ "expectedUpdatedAt", "title"?, "content"?, "forceEmpty"? }`.
  - Returns `404` if missing, `409` if `expectedUpdatedAt` is stale, `422` if `content` is blank/whitespace without `forceEmpty: true`.
  - Returns **`200 OK`**: `{ "slug", "title", "content", "updatedAt" }`.
- **`DELETE /api/notes/<slug>`**
  - Moves `<slug>.md` to `notes/.trash/<slug>.<timestamp>.md` (`404` if missing).
  - Returns **`200 OK`**: `{ "deleted": true, "slug": "<slug>" }`.

---

## 7. Standard Error Responses

| Status | Code | Meaning |
| :--- | :--- | :--- |
| `400` | `BAD_REQUEST` | Malformed JSON, invalid slug/ID, missing required field, or missing `expectedUpdatedAt` |
| `404` | `NOT_FOUND` | Unknown collection, item ID, or note slug |
| `409` | `CONFLICT` | Stale `expectedUpdatedAt` (`currentUpdatedAt` included in body; command conflicts also include `entity` and `id`) or duplicate ID/slug on `POST` |
| `409` | `ALREADY_PROMOTED` | Idea is already `Promoted` or has a non-empty `promotedIntentId` (`entity`, `id`, `promotedIntentId`, `currentUpdatedAt` included) |
| `422` | `EMPTY_CONTENT` | Attempted to save blank note content without `forceEmpty: true` |

---

## 8. External Overrides & Jira Proxy

- **`GET /adapters/<filename>`**: Resolve from `$COCKPIT_HOME/adapters/<filename>` first, falling back to `cockpit-app/src/integrations/<stem>.default.js`.
- **`GET /reference-data/<filename>`** *(Legacy / Optional)*: Resolve from `$COCKPIT_HOME/reference-data/<filename>` first, falling back to `cockpit-app/reference-data/<filename>`. `cockpit-app/` no longer ships or fetches `pi-calendar.json`; PI/sprint calendar data is supplied by the Jira adapter below.
- **`GET|POST|PUT|PATCH|DELETE /proxy`** (plus `OPTIONS /proxy`): Relays upstream Jira requests via `X-Jira-Target` (or `POST /proxy` JSON `{ url, method, headers, body }` fallback) using enterprise SSL/Windows cert stores.

### Jira Adapter JS Contract — `getPiCalendar(config)`

`cockpit-app/` calls `getPiCalendar(store.jiraState)` once at boot via `loadJiraAdapter()`:

- **Signature:** `async getPiCalendar(config = {}) => Promise<PiSprint[]>`
- **Input (`config`):** Current `store.jiraState` (`{ baseUrl, token, ... }`).
- **Output (`PiSprint[]`):** Array of objects with:
  - `pi` (`string`, e.g. `"26.8"`)
  - `sprint` (`number`, e.g. `1`)
  - `label` (`string`, e.g. `"PI 26.8 · Sprint 1"`)
  - `startDate` (`string`, `"YYYY-MM-DD"`)
  - `endDate` (`string`, `"YYYY-MM-DD"`)
- **Fallback semantics:** Returning `[]` (or omitting `getPiCalendar` in a custom adapter) leaves `store.piCalendar` empty without blocking app boot; `span.js` and `roadmap.js` fall back to quarters, months, and dates.
