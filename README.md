# PM Cockpit

A fast, local-first operating plane for Product Managers—bringing your **This Week** dashboard, **Intents**, **Roadmap**, **Objectives & OST**, **Discovery**, **Problems & Opportunities**, **Solutions**, **To-Dos**, **Meeting Notes**, and **Jira** into one distraction-free workspace.

No accounts, no cloud lock-in, and no build step required.

---

## Features

- **This Week — Start Monday With Clarity**
  - Default dashboard showing your starred P0 to-dos (with completed items scoped to the current Mon–Sun week), starred meetings for the week with a past-meeting indicator, and Discovery backlog items needing action (`Needs Scheduling` or `Notes Captured`)
  - Click straight into the relevant To-Do or Discovery item with target highlighting so you can act without hunting
- **Objectives — Opportunity-Solution Tree (OST)**
  - Organize strategic objectives and key results with collapsible Objective bands, `Problem/Opportunity → Solution` branch cards, and collapsible orphan trays (`Unassigned to an Objective`, `Intents not linked from any Solution`)
  - Inspect items in a slide-over drawer and jump straight into context with `View in Tree ↗` from any inspector
- **Intent — Keep Strategy & Execution Aligned**
  - Organize outcomes by quarter, product/theme, SDLC stage, and health status so you can spot risks, blockers, and stalled work early
  - Review the grouped **Provenance** (`Objective → Problem/Opportunity → Solution → Intent`) and risk-first **Evidence** (`Contradicts → Supports → Context`) inspector alongside supporting docs, links, and next actions
- **Roadmap — Visualize Delivery Over Time**
  - See how your intents and linked Jira epics line up across PIs, sprints, months, or custom date ranges in a single timeline
  - Group work by product, drill into epic sub-rows when needed, and capture new intents right from the roadmap
- **Discovery — Build a Consistent Customer Habit**
  - Track your weekly and quarterly discovery cadence against your goals so customer learning stays continuous, not ad-hoc
  - Log interviews and research alongside an interview pipeline to manage outreach, scheduling, and rich-text prep notes in one place
  - Pull discovery takeaways directly from meeting notes and generate ready-to-use synthesis prompts
- **Problems & Opportunities — Focus on the Highest-Value Needs**
  - Review customer frictions and unmet needs in an active-queue-first view sorted by net impact
  - Filter by combined Type/Origin, status, or source, edit rich-text summaries, inspect risk-first discovery evidence (`Contradicts → Supports → Context`), and copy filtered items into Gemini with **Analyze with Gemini**
- **Solutions — Shape Solutions & Promote to Intent**
  - Capture solution hypotheses with rich-text rationale, link them to validated Problems & Opportunities, and track their review status
  - Atomically promote a ready Solution into an active **Intent** while keeping the shared **Provenance + Evidence** inspector in sync across Objectives, Problems, Solutions, and Intents
- **To-Dos — Triage & Execute Without Clutter**
  - Capture rich-text tasks, cycle status and priority in a single click, and sort by importance and urgency so the right work rises to the top
  - Track target dates, flag blockers, note who requested an item, and let completed tasks tuck away automatically to keep your list calm
- **Notes — Turn Meetings Into Action**
  - Keep reverse-chronological daily meeting notes stored as individual Markdown files with fast keyboard formatting and quick links
  - Import your day's meetings in one paste, tag action items with `@todo` to send them straight to your To-Dos list, and bridge relevant notes into Discovery
- **Jira — Stay on Top of Delivery Without Tab-Hopping**
  - Monitor sprint progress, flagged blockers, and PI epics prioritized at a glance
  - Sync live from Jira (`v2-token` auth via local `/proxy`) and create new Stories or Epics with rich-text descriptions (automatically serialized to Jira Wiki Markup) without leaving your workspace
- **Local-First & Yours to Own**
  - Your data stays on your machine in plain JSON and Markdown files managed by the local HTTP Command Port (`dev_server.py` / work `server.py`), with rolling `.bak/` snapshots, `.trash/` soft-deletes, optimistic concurrency, and JSON export/import
- **Fast Navigation & Personalization**
  - Jump anywhere or trigger actions in milliseconds with `Ctrl+K` / `Cmd+K`
  - Customize built-in Gemini synthesis prompts under **Settings → LLM Prompts** (`#/settings/prompts`) with clickable `{{placeholder}}` chips and one-click reset to defaults
  - Pre-fill your default team/squad for new intents and pick from four themes (**Dark**, **Light**, **Navy Emerald**, and **Midnight Teal**)

---

## Prerequisites

- **OS:** Windows, macOS, or Linux
- **Browser:** Any modern browser (Chrome, Edge, Brave, Arc, Firefox, or Safari)
- **Local Web Server:** Python 3 (`python` on Windows, `python3` on macOS/Linux). Required to serve ES modules from `cockpit-app/`, persist collections/notes via `/api/*`, resolve `/adapters/*` & `/reference-data/*` overrides, and proxy Jira requests via `/proxy`.
- **Development / Testing (optional):** Node.js 22+ (for typechecking, unit tests, coverage, and Playwright E2E tests).

---

## Getting Started

### 1. Run the App Locally

1. Clone this repository:
   ```bash
   git clone https://github.com/dphseven/pm-cockpit.git
   cd pm-cockpit
   ```
2. Start the zero-dependency local Python server (serves `cockpit-app/` on `http://127.0.0.1:8000` and persists data in `.dev-data/`):
   ```bash
   # Windows
   python dev_server.py

   # macOS / Linux
   python3 dev_server.py
   ```
   *(You can also run `npm run dev`, pass a custom port such as `python dev_server.py 8080` or `PORT=8080`, point to a custom folder with `--data-dir` / `COCKPIT_DATA_DIR`, or reset `.dev-data/` from `cockpit-app/mock-data/` with `--reset`.)*
3. Open `http://127.0.0.1:8000` in your browser.

*(Opening `cockpit-app/index.html` directly via `file://` is not supported because browsers block ES module imports and `/api/*` requests on `file://` origins.)*

### 2. Custom / Work Overrides (`$COCKPIT_HOME`)

All browser runtime assets live inside `cockpit-app/` so upstream updates never overwrite your work-specific customizations:

1. **Jira Adapter & PI Calendar:** Copy `cockpit-app/src/integrations/jiraAdapter.default.js` to `~/.pm-cockpit/adapters/jiraAdapter.js` (or `$COCKPIT_HOME/adapters/jiraAdapter.js`) and customize your auth headers, custom fields, PI/span extraction, `getPiCalendar(config)` sprint/PI schedule, or `/proxy` routing. External adapters read `window.CockpitCore` (`{ ENV, normalizeSpanInput }`) rather than relative `../src/core/*` imports.
2. `dev_server.py` (and work `server.py`) automatically serve `$COCKPIT_HOME` overrides at `/adapters/*` whenever present, falling back to `cockpit-app/` defaults otherwise. Missing adapter methods fall back individually to `jiraAdapter.default.js`.

---

## Useful Shortcuts

| Shortcut            | Action                                                                 |
| ------------------- | ---------------------------------------------------------------------- |
| `Ctrl+K` / `Cmd+K`  | Open Command Palette                                                   |
| `Ctrl+B` / `Cmd+B`  | Bold text (Notes, To-Dos, Solutions, Problems, Discovery Prep, Jira Desc)  |
| `Ctrl+I` / `Cmd+I`  | Italic text (Notes, To-Dos, Solutions, Problems, Discovery Prep, Jira Desc)|
| `- ` or `* `        | Start a bulleted list                                                  |
| `1. `               | Start a numbered list                                                  |
| `Tab` / `Shift+Tab` | Indent / outdent list items                                            |

---

## Development & Verification

Install dev dependencies (`npm install`) to run the verification suite:

```bash
npm run typecheck       # TypeScript JSDoc check (tsc --noEmit)
npm run test:unit       # Node unit & architecture/compliance tests
npm run test:coverage   # 100% line & branch coverage across src/core/ + allowlisted modules
npm run test:python     # Python dev_server.py HTTP Command Port v2 tests
npm run test:e2e        # Playwright end-to-end suite
npm test                # Runs typecheck + test:unit + test:e2e
```
