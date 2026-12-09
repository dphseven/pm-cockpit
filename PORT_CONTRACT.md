# PM Cockpit — HTTP Port Contract (`PORT_CONTRACT.md`)

> **Audience:** Backend Adapter maintainers & AI agents (`pm-cockpit-work/server.py`, `dev_server.py`).
> `cockpit-app/` is a zero-build frontend black box that communicates exclusively over this HTTP contract.

---

## 1. Environment & Health Endpoints

### `GET /health`
- **Response `200 OK` (`application/json`):**
  ```json
  { "status": "ok", "app": "pm-cockpit" }
  ```

### `GET /api/env`
- **Purpose:** Injects environment mode, badge label, Jira defaults, and capability flags on boot (replacing the legacy `window.CockpitEnv.storage` wrapper `index.html`).
- **Response `200 OK` (`application/json`):**
  ```json
  {
    "mode": "standalone",
    "envLabel": "",
    "jira": {
      "defaultBaseUrl": "",
      "defaultApiMode": "v2-token",
      "defaultJql": ""
    },
    "capabilities": {
      "folderSync": false,
      "jiraSync": true
    }
  }
  ```
- **Fallback:** If `GET /api/env` returns `404` or fails, `cockpit-app/` boots in `"static"` mode with safe defaults and passive `localStorage` fallback.

---

## 2. Collection Endpoints (`/api/collection/<name>`)

All domain collections use uniform JSON `GET` and `PUT` endpoints:
- **`GET /api/collection/<name>`** → Returns `200 OK` with the canonical JSON payload for `<name>` (or empty canonical default if not yet created). Returns `404` for unknown collection names.
- **`PUT /api/collection/<name>`** → Accepts `application/json`, persists atomically, and returns `200 OK` (`{ "status": "ok", "collection": "<name>" }`).

### Allowed `<name>` Values & Canonical Shapes

| Collection `<name>` | Storage Location (Work) | Canonical JSON Shape |
|---|---|---|
| `discovery` | `teamBrainDir` (shared Git repo) | Object `{ weeklyTarget, quarterlyTarget, entries: [...], backlog: [...] }` |
| `problems` | `teamBrainDir` (shared Git repo) | Top-level JSON Array `[...]` |
| `ideas` | `personalDataDir` (cloud-synced) | Top-level JSON Array `[...]` |
| `todos` | `personalDataDir` (cloud-synced) | Top-level JSON Array `[...]` |
| `intent` | `personalDataDir` (cloud-synced) | Object `{ operatingFocus: "", intents: [...] }` |
| `jira` | `personalDataDir` (cloud-synced) | Object `{ config: {}, issues: [...], lastSyncedAt: "", syncSource: "" }` |
| `profile` | `personalDataDir` (cloud-synced) | Object `{ name: "", sprintEndDate: "", team: "" }` |
| `prefs` | `personalDataDir` (cloud-synced) | Object `{ intentCompact, intentGroupByProduct, intentGroupByStage, roadmapCompressed, roadmapShowDone, roadmapGroupByProduct, todoSortMode }` |

*(Note: While `GET` should return the canonical shape above, `cockpit-app/` normalizers defensively accept missing optional fields and either bare arrays or wrapped objects on read.)*

---

## 3. Collection Item Schemas

### `discovery` (`{ weeklyTarget, quarterlyTarget, entries, backlog }`)
- **`entries[]`:**
  - Required: `id` (string), `title` (string), `date` (`YYYY-MM-DD`)
  - Optional: `persona` (`"PM" | "Engineer" | "Business Analyst" | "Leader"`), `type` (`"Interview" | "Viability/Test" | "Telemetry" | "Support" | "Competitive"`), `pm` (string), `summary`, `rawNotes`, `rawHtml`, `linkedProblems` (`string[]` of Problem IDs or titles), `tags` (`string[]`), `backlogId`, `sourceNoteId`, `createdAt`, `updatedAt`
- **`backlog[]`:**
  - Required: `id`, `title`
  - Optional: `topic`, `persona`, `type`, `pm` (string), `status` (`"Needs Scheduling" | "Reached Out" | "Scheduled" | "Completed" | "Cancelled" | "Declined" | "Deferred"`), `scheduledDate`, `notes`, `linkedProblems` (`string[]`), `discoveryId`, `noteId`

### `problems` (`[...]`)
- Required: `id` (string), `title` (string)
- Optional: `summary`, `type` (`"Problem" | "Opportunity"`), `origin` (`"Customer Discovery" | "Internal Stakeholder"`), `source`, `status` (`"New" | "Validated" | "Addressed" | "Parked"`), `linkedDiscovery` (`Array<{ discoveryId, relation: "supports" | "contradicts", note }>`), `tags` (`string[]`), `createdAt`, `updatedAt`

### `ideas` (`[...]`)
- Required: `id` (string), `title` (string)
- Optional: `description`, `status` (`"New" | "Exploring" | "Ready" | "Promoted" | "Archived"`), `problemIds` (`string[]`), `tags` (`string[]`), `promotedIntentId` (string), `createdAt`, `updatedAt`

### `todos` (`[...]`)
- Required: `id` (string), `text` (string)
- Optional: `html` (sanitized HTML), `done` (boolean), `starred` (boolean), `priority` (`"P0" | "P1" | "P2" | "someday" | "none"`), `targetDate` (`YYYY-MM-DD`), `sourceNoteId`, `sourceNoteTitle`, `createdAt`

### `intent` (`{ operatingFocus, intents }`)
- **`intents[]`:**
  - Required: `id` (string), `title` (string)
  - Optional: `start`, `end`, `sdlcStage`, `status`, `product`, `team`, `engLead`, `why`, `scope`, `waitingOn`, `docs` (`Array<{ name, url }>`), `epics` (`Array<string | { key, summary }>`), `updatedAt`

---

## 4. Markdown Notes Endpoints (`/api/notes`)

- **`GET /api/notes`**
  - Returns `200 OK`: `[{ "slug": "...", "title": "...", "updatedAt": "<ISO-8601>" }]`
- **`GET /api/notes/<slug>`**
  - Returns `200 OK`: `{ "slug": "...", "title": "...", "content": "<markdown>", "updatedAt": "<ISO-8601>" }` (or `404` if missing).
- **`PUT /api/notes/<slug>`**
  - Accepts: `{ "title": "...", "content": "<markdown>" }`
  - Writes `<slug>.md` to `personalDataDir/notes/` and returns `200 OK` with `{ "slug", "title", "content", "updatedAt" }`.
- **`DELETE /api/notes/<slug>`**
  - Deletes `<slug>.md` from disk and returns `200 OK` (`{ "deleted": true, "slug": "<slug>" }`) or `204 No Content`.

---

## 5. External Overrides & Jira Proxy (Preserved)

- **`GET /adapters/<filename>`**
  - Resolve from `$COCKPIT_HOME/adapters/<filename>` (default `~/.pm-cockpit/adapters/<filename>`) first, falling back to `cockpit-app/src/integrations/<stem>.default.js`.
- **`GET /reference-data/<filename>`**
  - Resolve from `$COCKPIT_HOME/reference-data/<filename>` first, falling back to `cockpit-app/reference-data/<filename>`.
- **`GET|POST|PUT|PATCH|DELETE /proxy`** (plus `OPTIONS /proxy` for CORS preflight)
  - Primary transport (used by `cockpit-app/src/integrations/jiraAdapter.default.js` when `ENV.jira.proxyUrl` is `"/proxy"`):
    - Sends the upstream target URL in the `X-Jira-Target` request header (`http://...` or `https://...`), using the original HTTP method, request headers, and request body directly.
    - `OPTIONS /proxy` must allow `X-Jira-Target`, `Content-Type`, and `Authorization` in `Access-Control-Allow-Headers`.
  - Optional fallback: `POST /proxy` without `X-Jira-Target` may also accept `{ "url": "https://...", "method": "GET|POST|PUT|...", "headers": {...}, "body": ... }`.
  - Relays upstream status, headers (excluding hop-by-hop headers), and body, using enterprise SSL/Windows cert stores (`COCKPIT_CA_BUNDLE`, `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL`, `COCKPIT_DIRECT_PROXY`).
