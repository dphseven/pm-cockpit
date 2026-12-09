# PM Cockpit — Release Notes (`RELEASE_NOTES.md`)

**Contract Impact:** `ADDITIVE` (Discovery Upcoming Filter, PM Field, New Statuses, & `/proxy` `X-Jira-Target` Alignment)

---

## Summary of Changes
1. **Discovery > Upcoming Enhancements (`cockpit-app/`):**
   - Added a status filter dropdown (`Open`, `All`, and individual statuses) to the **Upcoming** column.
   - Added a `900ms` debounce on status pill cycling so cards do not jump or hide mid-click.
   - Added `pm` (attached PM) to `discovery.entries[]` and `discovery.backlog[]`, with form inputs, `Log Discovery` carry-over, and `PM: <name>` badges.
   - Added `Cancelled`, `Declined`, and `Deferred` interview statuses to `discovery.backlog[].status`.
2. **Ideas Detail Inspector (`cockpit-app/`):**
   - Converted Ideas into a 70/30 split view with a right-hand detail panel for editing title/rationale (debounced autosave), linking/unlinking Problems & Opportunities via title/tag typeahead, and adding/removing tags (no schema or contract change).
   - Added **+ Start Idea** in the Problems & Opportunities detail inspector to create a new linked Idea and jump directly to Ideas.
   - Added a **Linked Ideas** section in the Problems & Opportunities detail inspector with click-through to open each Idea.
   - Added **Linked Problems / Opportunities** and **Linked Ideas** click-through cards in the Discovery detail drawer.
   - Added **+ Problem / Opportunity** create, edit, and delete modal in Problems & Opportunities (persisting via `PUT /api/collection/problems`).
   - Added **✦ Copy Prompt for Gemini** in the Ideas toolbar to copy visible ideas along with their linked Problems/Opportunities and Discovery evidence.
3. **Aligned `/proxy` Transport in `PORT_CONTRACT.md`:**
   - Updated `PORT_CONTRACT.md` Section 5 to match `jiraAdapter.default.js`'s `X-Jira-Target` header transport (`GET|POST|PUT|PATCH|DELETE /proxy` + `OPTIONS /proxy` allowing `X-Jira-Target`), with `POST /proxy` JSON envelope as optional fallback.

---

## Adapter Action Required (`pm-cockpit-work/server.py`)
1. **Verify `/proxy` supports `X-Jira-Target` across HTTP methods** (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, and `OPTIONS` preflight allowing `X-Jira-Target`, `Content-Type`, `Authorization`).
2. **Preserve additive `discovery` fields:** Ensure `teamBrainDir` read/merge/write preserves `pm` on `entries[]` and `backlog[]` and accepts `"Cancelled"`, `"Declined"`, and `"Deferred"` in `backlog[].status`.
3. **Support `PUT /api/collection/problems` (two-way `teamBrainDir` sync):** Problems & Opportunities now supports creating, editing, and deleting items in the UI; ensure `server.py` handles `PUT /api/collection/problems` with read-merge-write by `id` (preserving any non-Cockpit fields on disk).

---

## Previous: Initial HTTP Collection Port Migration (`BREAKING`)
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
   - `/adapters/jiraAdapter.js`, `/reference-data/pi-calendar.json`, and `/proxy` remain outside `cockpit-app/`.

### Adapter Action (`pm-cockpit-work/server.py`)
1. Serve static files from `cockpit-app/` (instead of `app/`).
2. Implement `GET /api/env` returning `{ mode: "internal", envLabel, jira, capabilities: { folderSync: false, jiraSync: true } }` from `cockpit.config.json`.
3. Implement `GET/PUT /api/collection/<name>` per `PORT_CONTRACT.md` (`discovery` and `problems` → `teamBrainDir`; `ideas`, `todos`, `intent`, `jira`, `profile`, `prefs` → `personalDataDir`).
4. Implement `GET/PUT/DELETE /api/notes(/<slug>)` backed by `personalDataDir/notes/*.md`.
5. Keep existing `/adapters/*`, `/reference-data/*`, `/proxy`, and `GET /health` handlers intact.
