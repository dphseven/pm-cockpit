# PM Cockpit (`app/`) — Work-Side Agent Guidelines

You are operating inside the `app/` runtime package of PM Cockpit (zero-build ES modules served by `server.py`, Python standard library only).

## Core Rules
- **Treat `app/` as read-only for company customizations:** On updates from home, `app/` is wiped and replaced. Never put org-specific code inside `app/` unless it is an urgent bug fix.
- **External overrides (`$COCKPIT_HOME`, default `~/.pm-cockpit/`):**
  - **Jira adapter:** Place customizations in `~/.pm-cockpit/adapters/jiraAdapter.js` (served automatically at `/adapters/jiraAdapter.js`). Read shared helpers from `window.CockpitCore` (`{ ENV, normalizeSpanInput }`) instead of `../src/core/*` relative imports, and route Jira API requests through `POST /proxy` (`{ url, method, headers, body }`).
  - **PI calendar:** Place custom PI dates in `~/.pm-cockpit/reference-data/pi-calendar.json`.
- **Urgent fixes inside `app/`:** If you must patch a bug or urgent feature inside `app/`, immediately append an entry to `~/.pm-cockpit/work-patches.md` (`Status: pending-home-port`, files touched, root cause, fix summary, and home follow-up) so it isn't lost when `app/` is replaced.

## Architecture & Safety (`src/`)
- **No build step:** Native browser ES modules only. Keep `app.js` as the `<script defer src="app.js">` entrypoint.
- **Unidirectional layering:** `core/` never imports `integrations/`, `ui/`, or `planes/`; `integrations/` never imports `ui/` or `planes/`; `ui/` never imports `planes/`; `main.js` is the single composition root.
- **HTML & URLs:** Sanitize `contentEditable` HTML with `sanitizeTodoHtml()`, escape dynamic text with `escapeHtml()`, and validate external links with `isSafeUrl()`.

## Server & Verification
- **Run:** `python server.py` (from `app/`) or `python app/server.py` (from parent).
- **Enterprise SSL/Proxy:** `server.py` loads Windows `ROOT`/`CA` cert stores automatically. Use env vars (`COCKPIT_CA_BUNDLE` / `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, `COCKPIT_DIRECT_PROXY=1`, `PORT`) instead of patching `server.py`.
- **Verify:** Check `GET /health` (`{"status": "ok", "app": "pm-cockpit"}`) and test in Island/Chrome.

## Reconciling Diverged Work Changes
Before replacing `app/` with a newer copy from home after substantial local work:
1. **Stage side-by-side:** Back up/rename your existing `app/` → `work-app/` and place the incoming home `app/` in `home-app/` so nothing is overwritten prematurely.
2. **Triage all diffs in `work-app/` into 3 buckets:**
   - **Org/Jira-specific** (custom fields, auth, `/proxy`, PI rules) → move into `~/.pm-cockpit/adapters/jiraAdapter.js` or `~/.pm-cockpit/reference-data/pi-calendar.json`.
   - **Core UI/feature fixes** → log in `~/.pm-cockpit/work-patches.md` (`Status: pending-home-port`) to port and test at home (or re-apply into `home-app/` while keeping them logged).
   - **Superseded workarounds** (e.g., SSL/caching/adapter-loading hacks now handled by `server.py` and `adapterLoader.js`) → discard.
3. **Cut over:** Once `home-app/` is verified, rename `home-app/` → `app/` so `python app/server.py` and shortcuts continue working unchanged.
