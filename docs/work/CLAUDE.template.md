# PM Cockpit (Work Root) — Agent Guidelines (`CLAUDE.md` Template)

> Copy this template to `pm-cockpit-work/CLAUDE.md` on the work machine.
> Keep `cockpit-app/` as an untouched black box; all environment wiring lives in `server.py` and `cockpit.config.json`.

---

## Core Guardrails
1. **Black-Box `cockpit-app/` Rule:**
   - **NEVER** read, grep, list, or modify any file inside `cockpit-app/`.
   - Treat `cockpit-app/` as an opaque upstream release bundle.
2. **Editable Scope:**
   - Only modify `server.py` and `cockpit.config.json` (plus external overrides under `$COCKPIT_HOME/`, default `~/.pm-cockpit/`).
3. **Latency Discipline:**
   - Do not run broad repo-wide searches or inspect `node_modules` / `.git`. Read only the specific files required by the task.

---

## Spec-First Upgrade Workflow (`/cockpit-new-build`)
When a new home drop (`cockpit-app/` + `docs/work/`) arrives:
1. **Read `docs/RELEASE_NOTES.md` first.**
2. **If `Contract Impact: NONE`:** Stop immediately and confirm no `server.py` changes are needed.
3. **If `Contract Impact: ADDITIVE` or `BREAKING`:**
   - Read `docs/PORT_CONTRACT.md` (v2.0) for exact endpoint, concurrency, and JSON schema specifications.
   - Apply the minimal targeted change in `server.py` (or `cockpit.config.json`).
   - Verify with a quick `curl` / HTTP smoke check against `http://127.0.0.1:8000/health`, `/api/env`, and affected `/api/*` endpoints.

---

## HTTP Command Port v2.0 Handler Expectations (`server.py`)
- **Localhost Boundary:** Bind strictly to `127.0.0.1`.
- **Disable Browser Caching (`Cache-Control: no-store`):** Send `Cache-Control: no-store` on static responses (HTML, JS/ES modules, CSS, JSON) so browser caches never mix old and new ES modules after a `cockpit-app/` upgrade.
- **Granular Commands Only:** Implement `POST`/`PATCH`/`DELETE` routes per `PORT_CONTRACT.md` v2.0 (array items, nested sub-collections, singletons, and notes).
- **Optimistic Concurrency (`409 Conflict`):** Every `PATCH` must check `expectedUpdatedAt` against the on-disk `updatedAt` and return `409` with `{ "error", "code": "CONFLICT", "currentUpdatedAt" }` when stale.
- **Non-Destructive `PATCH`:** Merge only fields present in the request body; preserve omitted or teammate-authored fields on disk.
- **Soft-Delete Only:** `DELETE` must archive records (e.g., `deletedAt` / `notes/.trash/<slug>.<timestamp>.md`) and never perform destructive `rm`.
- **Blank-Content Guard (`422`):** Reject blank `PATCH /api/notes/<slug>` `content` with `422` unless `forceEmpty: true`.
- **Atomic Writes & Backups:** Write a rolling `.bak` snapshot before replacing target files (`temp file` + `fsync` + `os.replace()`).

---

## Single-Store & Storage Boundaries (`cockpit.config.json`)
- **Personal Cockpit Data (`personalDataDir`):**
  - Route `intent`, `todos`, `ideas`, `jira`, `profile`, `prefs`, and `notes` (`*.md`) to `personalDataDir` (local cloud-synced folder).
- **Shared Team Brain (`teamBrainDir`):**
  - Route `discovery` and `problems` to `teamBrainDir` (shared team Git repository) as the **single source of truth**.
  - **Never** duplicate shared records into a separate Cockpit datastore.
  - **Never** strip or break existing fields authored by teammates or CLI workflows—only append/update additive fields safely.

---

## Preserved External Overrides (`$COCKPIT_HOME`)
- **Jira Adapter:** `~/.pm-cockpit/adapters/jiraAdapter.js` (served at `/adapters/jiraAdapter.js`; also supplies PI/sprint calendar data via `getPiCalendar(config)`).
- **Proxy:** `/proxy` (forwarding requests with the `X-Jira-Target` header, plus `POST /proxy` JSON fallback) handles enterprise SSL/Windows cert stores via env vars (`COCKPIT_CA_BUNDLE`, `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, `COCKPIT_DIRECT_PROXY=1`).
