# PM Cockpit

A fast, local-first operating plane for Product Managers—bringing your **Intents**, **To-Dos**, **Meeting Notes**, and **Jira** into one distraction-free workspace.

No accounts, no cloud lock-in, and no build step required.

---

## Features

- **Intent**
  - Track your **Current Operating Focus** at the top of the plane.
  - Manage outcomes across rolling quarters (`Q1`–`Q4`) and health statuses (`On Track`, `At Risk`, `Blocked`, `Paused`, `Done`).
  - Attach links/docs and next actions in the right-hand inspector.
- **To-Dos**
  - Inline rich-text to-dos with 1-click status (`To-Do` → `Doing` → `Done`) and priority (`P0`, `P1`, `P2`, `Some Day`) cycling.
  - Completed items automatically hide after a brief pause (toggle **Show Done** in the toolbar to view them).
  - Star important items, track target dates, flag blockers, and record requestors.
- **Notes**
  - Day-by-day meeting notes with rich-text formatting (`Ctrl+B` / `Cmd+B`, `Ctrl+I` / `Cmd+I`, `-` / `*` / `1.` lists, `Tab` to indent, paste URLs over selected text to link).
  - **Import Meetings** from a semicolon-delimited list (e.g. from your morning calendar summary).
  - Tag action items with `@todo` and click **Add To-Dos** to pull them straight into your To-Dos list.
- **Jira**
  - **Sprint Pulse** tracker, **Blocked & Flagged** summary, and PI Epic overview widgets.
  - Create Stories/Epics or sync issues directly from your Jira instance (configured in **Settings → Jira Integration**), or import a `jira.json` file.
- **Local-First Storage & Folder Sync**
  - Saves your data locally in `intent.json`, `todos.json`, `notes.json`, and `jira.json` inside your connected Data Folder (so you can back up or sync via a local directory, OneDrive, or Dropbox).
- **Command Palette & Themes**
  - Press `Ctrl+K` (or `Cmd+K` on Mac) anywhere to jump between views, create items, or export JSON.
  - Switch between **Dark** and **Light** themes in **Settings → Appearance**.

---

## Prerequisites

- **OS:** Windows or macOS
- **Browser:** A Chromium-based browser (**Chrome, Edge, Brave, or Arc**) is required for **Local Data Folder** sync.
  - *Safari and Firefox* do not support the File System Access API; in those browsers, data stays in browser `localStorage` and can be backed up via JSON export/import in **Settings → Data & Sync**.
- **Local Web Server:** Python (`python` on Windows, `python3` on macOS). `python app/server.py` (or `python server.py` from inside `app/`) is required for ES modules, `/adapters/*` & `/reference-data/*` overrides, and `POST /proxy`.

---

## Getting Started

### 1. Run the App Locally
Serve the folder over `http://localhost` (required by the browser for Data Folder sync):

1. Download or clone this repository:
   ```bash
   git clone https://github.com/dphseven/pm-cockpit.git
   cd pm-cockpit
   ```
2. Start the zero-dependency local Python server (serves `app/` on `http://127.0.0.1:8000`, supports `/adapters/*` overrides and `POST /proxy`):
   ```bash
   # Windows
   python app/server.py

   # macOS / Linux
   python3 app/server.py
   ```
   *(Pass a port number as an argument, e.g. `python app/server.py 8080`, or set `PORT=8080`.)*
3. Open `http://127.0.0.1:8000` in your browser.

### Custom / Work Jira Adapter Overrides
Runtime files live inside `app/` so upstream updates never overwrite your work-specific Jira integration:
1. Copy `app/src/integrations/jiraAdapter.default.js` to `~/.pm-cockpit/adapters/jiraAdapter.js` (or set `COCKPIT_HOME` to a custom directory and place it in `$COCKPIT_HOME/adapters/jiraAdapter.js`).
2. Customize your auth headers, custom fields, PI extraction, or route requests through `POST /proxy`.
3. `app/server.py` automatically serves `~/.pm-cockpit/adapters/jiraAdapter.js` at `/adapters/jiraAdapter.js` whenever present, falling back to `app/src/integrations/jiraAdapter.default.js` otherwise.

---

### 2. Connect Your Data Folder

1. Click the red **`Local only · Connect folder`** pill at the bottom of the left sidebar.
2. Choose or create a folder on your machine (for example, inside OneDrive or Dropbox) and grant read/write permission.

The pill turns green (**`Synced: <folder-name>`**) and keeps `intent.json`, `todos.json`, and `notes.json` in sync automatically. When you reopen the app on a new day, click **Reconnect Folder** to resume syncing.

*(Note: Opening `index.html` directly via `file://` is not supported because browsers block ES module imports on `file://` origins. Always use `python app/server.py`.)*

---

## Useful Shortcuts

| Shortcut            | Action                       |
| ------------------- | ---------------------------- |
| `Ctrl+K` / `Cmd+K`  | Open Command Palette         |
| `Ctrl+B` / `Cmd+B`  | Bold text (Notes & To-Dos)   |
| `Ctrl+I` / `Cmd+I`  | Italic text (Notes & To-Dos) |
| `- ` or `* `        | Start a bulleted list        |
| `1. `               | Start a numbered list        |
| `Tab` / `Shift+Tab` | Indent / outdent list items  |
