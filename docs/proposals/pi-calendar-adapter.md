# Proposal: PI & Sprint Calendar via Jira Adapter

> **Status:** Draft Proposal  
> **Scope:** `cockpit-app/`, `~/.pm-cockpit/` (work overrides), and `docs/work/` contracts

---

## 1. Problem & Motivation

Currently, `cockpit-app/reference-data/pi-calendar.json` contains organization-specific Program Increment (PI) and sprint dates, and `cockpit-app/src/main.js` fetches it at boot via `loadPiCalendar()`:

- `cockpit-app/src/main.js` (`loadPiCalendar`) fetches `ENV.piCalendarUrl` or `reference-data/pi-calendar.json` and writes `data.sprints` to `store.piCalendar` (`cockpit-app/src/core/state.js`).
- Downstream consumers—`cockpit-app/src/core/span.js`, `cockpit-app/src/planes/roadmap.js`, and `cockpit-app/src/planes/jira.js`—only read `store.piCalendar` as a normalized array of `{ pi, sprint, label, startDate, endDate }`.

Because PI cadence and sprint boundaries are work-specific (updated ~1x/year) rather than universal, this data belongs in the work domain (`~/.pm-cockpit/adapters/jiraAdapter.js`) instead of inside `cockpit-app/`.

---

## 2. Core App (`cockpit-app/`) Changes

### 2.1 Add `getPiCalendar(config)` to the Jira Adapter Interface

Export a new async method in `cockpit-app/src/integrations/jiraAdapter.default.js`:

```js
/**
 * Return normalized PI/sprint calendar entries for the current environment.
 * @param {object} [config] - Current `store.jiraState` (baseUrl, token, etc.)
 * @returns {Promise<Array<{ pi: string, sprint: number, label: string, startDate: string, endDate: string }>>}
 */
export async function getPiCalendar(config = {}) {
  return [];
}
```

- **Graceful default:** `span.js` and `roadmap.js` already degrade cleanly to quarters, months, and ISO dates when `store.piCalendar` is empty (`[]`).
- **Per-method fallback:** `cockpit-app/src/core/adapterLoader.js` merges custom adapter exports over `jiraAdapter.default.js` per method. Existing custom adapters that do not yet implement `getPiCalendar` will continue to work (falling back to `[]` with a `degraded` status warning) rather than breaking.

### 2.2 Replace `fetch("reference-data/pi-calendar.json")` with Adapter Call at Boot

Update `loadPiCalendar()` in `cockpit-app/src/main.js` to call the adapter once at boot instead of fetching `reference-data/pi-calendar.json`:

1. **Adapter invocation:**
   - Call `const adapter = await loadJiraAdapter();`
   - Call `const sprints = await adapter.getPiCalendar(store.jiraState);`
2. **Validation:**
   - Verify the returned value is an array of `{ pi, sprint, label, startDate, endDate }` entries and assign `store.piCalendar`.
3. **UI synchronization:**
   - Run the existing refresh hooks (`ensureCustomRangeDefaults()`, `populateCustomSelects()`, `renderJira()`, and `syncRoadmapControls()` + `renderRoadmap()` if `ui.activeView === "roadmap"`).

Loading once at boot keeps `store.piCalendar` immediately available for `span.js` (`parseSpanTimestamp()`) in Intent and Roadmap without extra lazy-loading or caching complexity.

### 2.3 Clean Up `cockpit-app/reference-data/pi-calendar.json` & Tests

- Remove the work-specific `cockpit-app/reference-data/pi-calendar.json` (or replace it with a minimal, neutral test fixture if needed for `dev_server.py` smoke tests).
- Update `tests/unit/span.test.mjs`, `tests/unit/env.test.mjs`, and `tests/smoke.spec.mjs` to test `getPiCalendar` adapter loading/fallback and remove assumptions about fetching `reference-data/pi-calendar.json`.

---

## 3. Local Work Solution (`pm-cockpit-work/` & `~/.pm-cockpit/`)

Because `pm-cockpit-work/` treats `cockpit-app/` as an untouched black box and serves custom adapters from `$COCKPIT_HOME` (default `~/.pm-cockpit/`), the work-side changes are isolated to the adapter:

### 3.1 `~/.pm-cockpit/adapters/jiraAdapter.js` (Primary Work Change)

Implement `export async function getPiCalendar(config = {})` returning your organization's PI/sprint array:

- **Static / annual calendar (primary path):** Embed or import your work PI calendar data directly in `jiraAdapter.js` (matching the existing `{ pi, sprint, label, startDate, endDate }` sprint shape) and return it. Extending the calendar ~1x/year only touches `~/.pm-cockpit/adapters/jiraAdapter.js`—no `cockpit-app/` or `server.py` edits required.
- **Optional live Jira API:** If you ever want to pull sprints dynamically instead, `getPiCalendar(config)` already receives `store.jiraState` and can use `jiraFetch` / `buildRequestOptions` via `/proxy`.

### 3.2 `server.py` & `cockpit.config.json` (No Required Changes)

- `server.py` already serves `GET /adapters/jiraAdapter.js` from `$COCKPIT_HOME/adapters/jiraAdapter.js` and relays Jira requests through `/proxy` (`X-Jira-Target` / `POST /proxy`).
- Existing `/reference-data/<filename>` handling in `server.py` and `piCalendarUrl` in `/api/env` can be left intact for backward compatibility (as unused fallbacks) or deprecated later.
- `~/.pm-cockpit/reference-data/pi-calendar.json` is no longer required once `jiraAdapter.js` implements `getPiCalendar()`.

---

## 4. Documenting the Contract Requirements (`docs/work/`)

Per `AGENTS.md` and `docs/work/CLAUDE.template.md`, any change to adapter expectations or `/api/env` must be documented across the three work-handoff files in `docs/work/`:

### 4.1 `docs/work/RELEASE_NOTES.md`

- **Contract Impact:**
  - Classify as **`ADDITIVE`** if `ENV.piCalendarUrl` / `/reference-data/` remain tolerated as no-ops and missing `getPiCalendar` falls back cleanly to `[]`.
  - Classify as **`BREAKING`** only if `piCalendarUrl` is removed from `/api/env` or `getPiCalendar` is made mandatory.
- **Work Action Required:**
  - `server.py`: No changes required; existing `/adapters/jiraAdapter.js` and `/proxy` routes handle everything.
  - `~/.pm-cockpit/adapters/jiraAdapter.js`: Implement `export async function getPiCalendar(config)` returning `Array<{ pi, sprint, label, startDate, endDate }>`.
  - `~/.pm-cockpit/reference-data/pi-calendar.json`: Deprecated; no longer read by `cockpit-app/`.

### 4.2 `docs/work/PORT_CONTRACT.md`

Under **Section 8 (External Overrides & Jira Proxy)**, add a subsection documenting the **Jira Adapter JS Contract** for `getPiCalendar`:

- **Method signature:** `async getPiCalendar(config) => Promise<PiSprint[]>`
- **Input (`config`):** Current `store.jiraState` (`{ baseUrl, token, ... }`).
- **Output (`PiSprint[]`):** Array of objects with:
  - `pi` (`string`, e.g. `"26.8"`)
  - `sprint` (`number`, e.g. `1`)
  - `label` (`string`, e.g. `"PI 26.8 · Sprint 1"`)
  - `startDate` (`string`, `YYYY-MM-DD`)
  - `endDate` (`string`, `YYYY-MM-DD`)
- **Invocation & error semantics:**
  - Called once at boot by `cockpit-app/` (`loadPiCalendar()`), receiving `store.jiraState` as `config`.
  - Returning `[]` or omitting the method leaves `store.piCalendar` empty without blocking boot; `span.js` and `roadmap.js` fall back to quarters, months, and dates.

### 4.3 `docs/work/CLAUDE.template.md`

Under **Preserved External Overrides (`$COCKPIT_HOME`)**:

- Remove the standalone `PI Calendar: ~/.pm-cockpit/reference-data/pi-calendar.json` bullet.
- Update the `Jira Adapter` bullet to note that `~/.pm-cockpit/adapters/jiraAdapter.js` also supplies PI/sprint calendar data via `getPiCalendar(config)`.
