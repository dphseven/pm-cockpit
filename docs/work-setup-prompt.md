I want to set up PM Cockpit for daily 1-click startup and live Jira sync in my locked-down corporate Windows environment (Capital One).

## Context
- All runtime files are isolated in `app/` (`app/index.html`, `app/app.js`, `app/styles.css`, `app/reference-data/`, `app/src/`, `app/server.py`).
- **Built-in server & CORS proxy:** `python app/server.py` (standard library only, default port `8000` or `PORT` / CLI arg) already serves `app/`, resolves `/adapters/jiraAdapter.js` from `~/.pm-cockpit/adapters/jiraAdapter.js` (or `$COCKPIT_HOME/adapters/jiraAdapter.js`) with fallback to `app/src/integrations/jiraAdapter.default.js`, and exposes a generic `POST /proxy` endpoint (`{ "url", "method", "headers", "body" }`).
- **Browsers available:** **Island** (preferred) or **Chrome** (NOT Edge). Both are Chromium-based and support `--app=` mode and the File System Access API (Local Data Folder sync).
- **Jira:** Behind our corporate firewall, using Personal Access Tokens (PATs — `v2-token` mode). Direct browser `fetch()` to Jira may be blocked by CORS.

## Environment Constraints
- **You are running inside a Docker container** and cannot directly inspect or launch apps on my Windows desktop host.
- Do **not** try to probe Windows paths (`C:\...`), `pythonw.exe`, or Island/Chrome from inside the container. Instead, write Windows-compatible scripts that auto-detect standard locations on the host, and give me short PowerShell/cmd commands to run on Windows if anything needs checking.

## What I'd Like You to Build

### 1. Create External Jira Adapter (`~/.pm-cockpit/adapters/jiraAdapter.js`)
- Do **not** modify files inside `app/` (keep `app/` clean for upstream updates).
- Copy `app/src/integrations/jiraAdapter.default.js` to `~/.pm-cockpit/adapters/jiraAdapter.js` (or `$COCKPIT_HOME/adapters/jiraAdapter.js`).
- Route Jira API calls through `POST /proxy` on `app/server.py` (sending `{ "url": targetUrl, "method": ..., "headers": ..., "body": ... }`) so corporate Jira requests bypass browser CORS.
- Customize any org-specific custom fields, PI extraction, or PAT headers in `~/.pm-cockpit/adapters/jiraAdapter.js`.

### 2. Create a Silent 1-Click Windows Launcher
- Write a Windows launcher (e.g., a PowerShell script + tiny `.vbs` wrapper so no console window flashes) that:
  1. Checks if `127.0.0.1:8000` is already listening (so clicking twice doesn't spawn duplicate servers).
  2. Starts `pythonw.exe app\server.py` silently in the background if not already running (auto-locating `pythonw.exe` via `PATH` or common Windows install paths).
  3. Auto-locates **Island** in standard Windows install paths (`%LOCALAPPDATA%`, `%ProgramFiles%`, `%ProgramFiles(x86)%`)—falling back to **Chrome** if Island isn't found—and launches `--app=http://127.0.0.1:8000`.
- Give me clear instructions on pinning a shortcut to my Windows Desktop or Taskbar.

### 3. Verification Steps for Me on Windows
- Provide a short checklist of commands I can run on my Windows host to verify:
  - `python app/server.py` starts and serves the app,
  - `/adapters/jiraAdapter.js` resolves my external override,
  - `POST /proxy` connects to our Jira instance without SSL/CORS errors, and
  - Island (or Chrome) opens cleanly in `--app=` mode.
