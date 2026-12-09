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
When a new home drop (`cockpit-app/`, `PORT_CONTRACT.md`, `RELEASE_NOTES.md`) arrives:
1. **Read `RELEASE_NOTES.md` first.**
2. **If `Contract Impact: NONE`:** Stop immediately and confirm no `server.py` changes are needed.
3. **If `Contract Impact: ADDITIVE` or `BREAKING`:**
   - Read `PORT_CONTRACT.md` for exact endpoint and JSON schema specifications.
   - Apply the minimal targeted change in `server.py` (or `cockpit.config.json`).
   - Verify with a quick `curl` / HTTP smoke check against `http://localhost:8000/health`, `/api/env`, and affected `/api/*` endpoints.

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
- **Jira Adapter:** `~/.pm-cockpit/adapters/jiraAdapter.js` (served at `/adapters/jiraAdapter.js`).
- **PI Calendar:** `~/.pm-cockpit/reference-data/pi-calendar.json` (served at `/reference-data/pi-calendar.json`).
- **Proxy:** `/proxy` (forwarding requests with the `X-Jira-Target` header, plus `POST /proxy` JSON fallback) handles enterprise SSL/Windows cert stores via env vars (`COCKPIT_CA_BUNDLE`, `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, `COCKPIT_DIRECT_PROXY=1`).
