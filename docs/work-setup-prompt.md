I want to set up PM Cockpit for daily 1-click startup and live Jira sync in my locked-down corporate Windows environment (Capital One).

## Context
- This is a zero-build static web app (`index.html`, `app.js`, `styles.css`, `pi-calendar.json`).
- **Browsers available:** **Island** (preferred) or **Chrome** (NOT Edge). Both are Chromium-based and support `--app=` mode and the File System Access API (Local Data Folder sync).
- **Jira:** Behind our corporate firewall, using Personal Access Tokens (PATs — `v2-token` mode in `app.js`). Direct browser `fetch()` to Jira may be blocked by CORS.

## Environment Constraints
- **You are running inside a Docker container** and cannot directly inspect or launch apps on my Windows desktop host.
- Do **not** try to probe Windows paths (`C:\...`), `pythonw.exe`, or Island/Chrome from inside the container. Instead, write Windows-compatible scripts that auto-detect standard locations on the host, and give me short PowerShell/cmd commands to run on Windows if anything needs checking.

## What I'd Like You to Build

### 1. Create `server.py` (Zero-Dependency Local Server + Jira Proxy)
- Use **Python standard library only** (no `pip install` required) so it runs cleanly on my Windows host Python.
- Bind strictly to `127.0.0.1:8080` (not `0.0.0.0`, to avoid Windows Firewall prompts).
- Serve static files from the repo root.
- Add a `/jira-proxy` endpoint supporting `GET`, `POST`, and `PUT` that forwards `Authorization` and `Content-Type` headers to the URL in `X-Jira-Target` (validated as `https://`).
- Override `log_message` so running under `pythonw.exe` (windowless on Windows) never crashes when `stdout`/`stderr` are `None`.
- Add graceful SSL handling for corporate root CAs (e.g., support `SSL_CERT_FILE` / `REQUESTS_CA_BUNDLE` if set, and include a clear note/fallback if Windows `urllib` hits `CERTIFICATE_VERIFY_FAILED` under Zscaler/corporate SSL inspection).

### 2. Update `app.js` to Use `/jira-proxy`
- Inspect all Jira `fetch()` calls in `app.js` (JQL search, issue creation, transitions, comments).
- Route Jira API calls through `/jira-proxy` (passing the target URL in `X-Jira-Target`) when running on `127.0.0.1` (or via a clean setting/auto-fallback), while preserving compatibility if opened without the proxy.

### 3. Create a Silent 1-Click Windows Launcher
- Write a Windows launcher (e.g., a PowerShell script + tiny `.vbs` wrapper so no console window flashes) that:
  1. Checks if `127.0.0.1:8080` is already listening (so clicking twice doesn't spawn duplicate servers).
  2. Starts `pythonw.exe server.py` silently in the background if not already running (auto-locating `pythonw.exe` via `PATH` or common Windows install paths).
  3. Auto-locates **Island** in standard Windows install paths (`%LOCALAPPDATA%`, `%ProgramFiles%`, `%ProgramFiles(x86)%`)—falling back to **Chrome** if Island isn't found—and launches `--app=http://127.0.0.1:8080`.
- Give me clear instructions on pinning a shortcut to my Windows Desktop or Taskbar.

### 4. Verification Steps for Me on Windows
- Provide a short checklist of commands I can run on my Windows host to verify:
  - `server.py` starts and serves the app,
  - `/jira-proxy` connects to our Jira instance without SSL/CORS errors, and
  - Island (or Chrome) opens cleanly in `--app=` mode.
