# PM Cockpit

A fast, local-first operating plane for Product Managers—bringing your **Intents**, **Roadmap**, **Discovery**, **Problems & Opportunities**, **To-Dos**, **Meeting Notes**, and **Jira** into one distraction-free workspace.

No accounts, no cloud lock-in, and no build step required.

---

## Features

- **Intent — Keep Strategy & Execution Aligned**
  - Pin your **Current Operating Focus** front and center so daily decisions stay anchored to what matters most
  - Organize outcomes by quarter, product/theme, SDLC stage, and health status so you can spot risks, blockers, and stalled work early
  - Keep supporting docs, links, and next actions attached to each outcome without hunting across tools
- **Roadmap — Visualize Delivery Over Time**
  - See how your intents and linked Jira epics line up across PIs, sprints, months, or custom date ranges in a single timeline
  - Group work by product, drill into epic sub-rows when needed, and capture new intents right from the roadmap
- **Discovery — Build a Consistent Customer Habit**
  - Track your weekly and quarterly discovery cadence against your goals so customer learning stays continuous, not ad-hoc
  - Log interviews and research alongside an interview pipeline to manage outreach, scheduling, and follow-ups in one place
  - Pull discovery takeaways directly from meeting notes and generate ready-to-use synthesis prompts
- **Problems & Opportunities — Focus on the Highest-Value Needs**
  - Review customer frictions and unmet needs in a clean, open-items-first view sorted by net impact
  - Filter by type, status, origin, or source and inspect the underlying discovery evidence supporting—or challenging—each opportunity
- **To-Dos — Triage & Execute Without Clutter**
  - Capture rich-text tasks, cycle status and priority in a single click, and sort by importance and urgency so the right work rises to the top
  - Track target dates, flag blockers, note who requested an item, and let completed tasks tuck away automatically to keep your list calm
- **Notes — Turn Meetings Into Action**
  - Keep reverse-chronological daily meeting notes with fast keyboard formatting and quick links
  - Import your day's meetings in one paste, tag action items with `@todo` to send them straight to your To-Dos list, and bridge relevant notes into Discovery
- **Jira — Stay on Top of Delivery Without Tab-Hopping**
  - Monitor sprint progress, flagged blockers, and PI epics prioritized at a glance
  - Sync live from Jira (or import an export) and create new Stories or Epics without leaving your workspace
- **Local-First & Yours to Own**
  - Your data stays on your machine in plain JSON files synced to a folder you choose (such as OneDrive or Dropbox), with easy manual backups and safe delete confirmations
- **Fast Navigation & Personalization**
  - Jump anywhere or trigger actions in milliseconds with `Ctrl+K` / `Cmd+K`
  - Pre-fill your default team/squad for new intents and pick from four themes (**Dark**, **Light**, **Navy Emerald**, and **Midnight Teal**)

---

## Prerequisites

- **OS:** Windows or macOS
- **Browser:** A Chromium-based browser (**Chrome, Edge, Brave, or Arc**) is required for **Local Data Folder** sync
  - *Safari and Firefox* do not support the File System Access API; in those browsers, data stays in browser `localStorage` and can be backed up via JSON export/import in **Settings → Data & Sync**
- **Local Web Server:** Python (`python` on Windows, `python3` on macOS). `python app/server.py` (or `python server.py` from inside `app/`) is required for ES modules, `/adapters/*` & `/reference-data/*` overrides, and `POST /proxy`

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
3. Open `http://127.0.0.1:8000` in your browser

### Custom / Work Jira Adapter Overrides
Runtime files live inside `app/` so upstream updates never overwrite your work-specific Jira integration:
1. Copy `app/src/integrations/jiraAdapter.default.js` to `~/.pm-cockpit/adapters/jiraAdapter.js` (or set `COCKPIT_HOME` to a custom directory and place it in `$COCKPIT_HOME/adapters/jiraAdapter.js`)
2. Customize your auth headers, custom fields, PI extraction, or route requests through `POST /proxy`
3. `app/server.py` automatically serves `~/.pm-cockpit/adapters/jiraAdapter.js` at `/adapters/jiraAdapter.js` whenever present, falling back to `app/src/integrations/jiraAdapter.default.js` otherwise

---

### 2. Connect Your Data Folder

1. Click the red **`Local only · Connect folder`** pill at the bottom of the left sidebar
2. Choose or create a folder on your machine (for example, inside OneDrive or Dropbox) and grant read/write permission

The pill turns green (**`Synced: <folder-name>`**) and keeps `intent.json`, `todos.json`, `notes.json`, and `discovery.json` in sync automatically. When you reopen the app on a new day, click **Reconnect Folder** to resume syncing.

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
