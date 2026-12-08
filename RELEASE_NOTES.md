# PM Cockpit — Release Notes (`RELEASE_NOTES.md`)

**Contract Impact:** `BREAKING` (Initial HTTP Collection Port Migration)

---

## Summary of Changes
1. **Zero-Touch Black-Box Bundle (`cockpit-app/`):**
   - Renamed `app/` → `cockpit-app/` and removed `server.py` and `CLAUDE.md` from inside the frontend bundle.
   - Added `cockpit-app/mock-data/` for standalone home testing.
2. **Retired `window.CockpitEnv.storage` Wrapper Pattern:**
   - Removed the synchronous `CockpitEnv.storage` + wrapper `index.html` + `reloadAll()` storage glue.
   - `cockpit-app/` now boots asynchronously via `GET /api/env` and persists all domains over the uniform HTTP Collection Port (`/api/collection/<name>` and `/api/notes/*`).
3. **Full Domain Coverage + Ideas Plane:**
   - Wired `discovery`, `problems` (Problems & Opportunities), `ideas` (new Ideas workspace with Problem linking & Intent promotion), `todos`, `intent`, `jira`, `profile`, `prefs`, and Markdown `notes`.
   - Added manual Refresh (`↻`) + debounced idle `window.focus` re-fetch on Discovery and Problems for shared-repo workflows.
4. **Preserved Jira Adapter & Proxy:**
   - `/adapters/jiraAdapter.js`, `/reference-data/pi-calendar.json`, and `POST /proxy` remain unchanged.

---

## Adapter Action Required (`pm-cockpit-work/server.py`)
1. **Serve static files from `cockpit-app/`** (instead of `app/`).
2. **Implement `GET /api/env`** returning `{ mode: "internal", envLabel, jira, capabilities: { folderSync: false, jiraSync: true } }` from `cockpit.config.json`.
3. **Implement `GET /api/collection/<name>` and `PUT /api/collection/<name>`** per `PORT_CONTRACT.md`:
   - Route `discovery` and `problems` to `teamBrainDir` (single source of truth; preserve any non-Cockpit fields in existing files).
   - Route `ideas`, `todos`, `intent`, `jira`, `profile`, `prefs` to `personalDataDir`.
4. **Implement `GET /api/notes`, `GET /api/notes/<slug>`, `PUT /api/notes/<slug>`, and `DELETE /api/notes/<slug>`** backed by `personalDataDir/notes/*.md`.
5. **Keep existing `/adapters/*`, `/reference-data/*`, `POST /proxy`, and `GET /health` handlers intact.**
