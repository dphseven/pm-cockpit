# PM Cockpit — Production Hardening & Refactor Proposal

## 1. Repo Strategy

We will **refactor in-place** inside `pm-cockpit` on a dedicated milestone branch (`harden/v2-command-port`) while keeping `main` as an untouched, working `v1` baseline (tagged `v1.0.0-legacy` before merge).

* **Why in-place:** Preserves working UI plane rendering (`roadmap`, `discovery`, `intent`, `jira`, `richText`, `span`) and existing Playwright E2E specs, avoids "second-system" UI regressions, and keeps `pm-cockpit-work` undisturbed until `v2` passes every gate.
* **Repo Visibility & Work Access:** `pm-cockpit` is **private** (and may remain private permanently, with your work GitHub account added as a **read-only collaborator** so you can download the repo as a zip when deploying to work).
* **Deferred History Nuke:** Keep `v1` git history intact *during* the refactor so we can diff against the baseline and `git bisect` regressions. Once `v2` is complete (and before ever making the repo public again, if desired), run a history leak scan and optionally perform an orphan-branch reset (`git checkout --orphan`) to launch with a clean commit history.

---

## 2. Architecture & Code Refactor

### A. Command-Driven Port (`PORT_CONTRACT.md` v2)

Replace whole-collection `PUT /api/collection/<name>` with explicit, granular commands.

> [!NOTE]
> **Soft-Delete Invariant:** Every `DELETE` command issued by `cockpit-app/` is an explicit user-initiated intent to remove an item or note. All deletes are **soft deletes**—it is the backend adapter's (`server.py` / `dev_server.py`) responsibility to archive records (e.g., `deletedAt` / `.trash/` folder) and never perform destructive hard deletes (`rm`).

#### 1. Domain Entities & Canonical Shapes

| Entity / Collection | Form | Canonical Shape | Mutable Unit(s) |
| :--- | :--- | :--- | :--- |
| `todos` | Array-based collection | `TodoItem[]` | Individual `TodoItem` (`id`, `updatedAt`) |
| `problems` | Array-based collection | `ProblemItem[]` | Individual `ProblemItem` (`id`, `updatedAt`) |
| `ideas` | Array-based collection | `IdeaItem[]` | Individual `IdeaItem` (`id`, `updatedAt`) |
| `discovery` | Nested collection | `{ weeklyTarget, quarterlyTarget, entries: [], backlog: [] }` | Top-level targets (`updatedAt`), `entries[]` (`id`, `updatedAt`), `backlog[]` (`id`, `updatedAt`) |
| `intent` | Nested collection | `{ operatingFocus, intents: [] }` | Top-level `operatingFocus` (`updatedAt`), `intents[]` (`id`, `updatedAt`) |
| `profile` | Singleton | `{ name, sprintEndDate, team, updatedAt }` | Whole singleton (`updatedAt`) |
| `prefs` | Singleton | `{ intentCompact, intentGroupByProduct, ..., updatedAt }` | Whole singleton (`updatedAt`) |
| `jira` | Singleton | `{ config, issues, lastSyncedAt, syncSource, updatedAt }` | Whole singleton (`updatedAt`) |
| `notes` | Document collection | Markdown files (`{ slug, title, content, updatedAt }`) | Individual note by `slug` (`updatedAt`) |

*(Schema addition: add `updatedAt` (ISO-8601) to `todos`, `discovery.backlog[]`, and top-level/singleton objects so every mutable resource supports optimistic concurrency via `expectedUpdatedAt`.)*

#### 2. UI Commands & Semantic Meaning

| Command (Method + Route) | Entity | Concurrency / Guards | Semantic Meaning |
| :--- | :--- | :--- | :--- |
| `GET /api/env` | System | Read-only | Hydrate runtime mode, `envLabel`, Jira defaults, and capability flags on boot. |
| `GET /api/collection/<name>` | All collections | Read-only | Hydrate authoritative collection state from disk; failure locks UI into Read-Only mode. |
| `GET /api/notes` | `notes` | Read-only | List active note metadata (`slug`, `title`, `updatedAt`) excluding `.trash/`. |
| `GET /api/notes/<slug>` | `notes` | Read-only | Load full markdown `content` and `updatedAt` for the selected note. |
| `POST /api/collection/<name>/items` | `todos`, `problems`, `ideas` | Validates required fields; assigns/verifies `id` | **Create** a new item in an array-based collection. |
| `PATCH /api/collection/<name>/items/<id>` | `todos`, `problems`, `ideas` | `expectedUpdatedAt` (`409` if stale) | **Update** specific changed fields on an existing item (e.g., toggle `done`, edit text/tags). |
| `DELETE /api/collection/<name>/items/<id>` | `todos`, `problems`, `ideas` | Explicit user Delete action only | **Soft-delete** one item from an array-based collection. |
| `POST /api/collection/discovery/entries` | `discovery.entries` | Validates required fields | **Log** a new customer discovery entry (optionally linked to `backlogId` / `sourceNoteId`). |
| `PATCH /api/collection/discovery/entries/<id>` | `discovery.entries` | `expectedUpdatedAt` (`409` if stale) | **Update** fields on an existing discovery entry (notes, summary, linked problems). |
| `DELETE /api/collection/discovery/entries/<id>` | `discovery.entries` | Explicit user Delete action only | **Soft-delete** one discovery entry. |
| `POST /api/collection/discovery/backlog` | `discovery.backlog` | Validates required fields | **Add** a new research backlog candidate. |
| `PATCH /api/collection/discovery/backlog/<id>` | `discovery.backlog` | `expectedUpdatedAt` (`409` if stale) | **Update** a backlog item (e.g., status transition, scheduled date, `discoveryId` link). |
| `DELETE /api/collection/discovery/backlog/<id>` | `discovery.backlog` | Explicit user Delete action only | **Soft-delete** one backlog item. |
| `PATCH /api/collection/discovery` | `discovery` | `expectedUpdatedAt` (`409` if stale) | **Update** `discovery` top-level targets (`weeklyTarget`, `quarterlyTarget`). |
| `POST /api/collection/intent/items` | `intent.intents` | Validates required fields | **Create** a new intent/roadmap initiative (directly or promoted from an `idea`). |
| `PATCH /api/collection/intent/items/<id>` | `intent.intents` | `expectedUpdatedAt` (`409` if stale) | **Update** specific fields on an intent (`sdlcStage`, `status`, dates, `why`, `scope`, `docs`, `epics`). |
| `DELETE /api/collection/intent/items/<id>` | `intent.intents` | Explicit user Delete action only | **Soft-delete** one intent item. |
| `PATCH /api/collection/intent` | `intent` | `expectedUpdatedAt` (`409` if stale) | **Update** the top-level `operatingFocus` statement. |
| `PATCH /api/collection/profile` | `profile` | `expectedUpdatedAt` (`409` if stale) | **Update** user profile fields (`name`, `sprintEndDate`, `team`). |
| `PATCH /api/collection/prefs` | `prefs` | `expectedUpdatedAt` (`409` if stale) | **Update** persisted view/layout preferences (`intentCompact`, `todoSortMode`, etc.). |
| `PATCH /api/collection/jira` | `jira` | `expectedUpdatedAt` (`409` if stale) | **Save** Jira adapter config and/or synced `issues` snapshot (`lastSyncedAt`, `syncSource`). |
| `POST /api/notes` | `notes` | `409` if `slug` already exists | **Create** a new markdown note file (`<slug>.md`). |
| `PATCH /api/notes/<slug>` | `notes` | `isDirty === true`; `expectedUpdatedAt` (`409`); rejects blank `content` (`422`) unless `forceEmpty: true` | **Save** edited note title/content when explicitly modified by the user. |
| `DELETE /api/notes/<slug>` | `notes` | Explicit Delete button only | **Soft-delete** a markdown note (adapter moves `<slug>.md` into `.trash/`). |

*(Infrastructure endpoints `GET /health`, `GET /adapters/<filename>`, `GET /reference-data/<filename>`, and `/proxy` remain unchanged.)*

### B. Frontend Hardening (`cockpit-app/`)
* **Boot & Hydration Lock (`src/core/state.js`):**
  * Explicit state machine: `BOOTING` → `READY` | `OFFLINE_READONLY`.
  * Block all outbound write commands until `GET /api/env` and all initial `GET /api/collection/*` + `GET /api/notes` succeed.
  * If boot or any initial `GET` fails, enter **Read-Only / Offline Banner** mode. Never fall back to empty defaults or `localStorage` for domain data.
* **Retire `"static"` Domain Mode & `folderSync.js`:**
  * Remove `localStorage` domain-data fallbacks from `src/core/env.js`, `src/planes/notes.js`, and `src/planes/discovery.js`.
  * Deprecate/remove `src/core/folderSync.js` (and `idb.js` if only used by `folderSync`) to eliminate conflicting sync datastores.
  * Restrict `localStorage` strictly to non-critical UI preferences (`THEME_KEY`, `VIEW_KEY`), guarded by explicit helper functions.
* **Command Client & Boundary Validation (`localhost`-Scoped):**
  * `src/core/contracts.js`: Runtime schema validators for every inbound `GET` response and every outbound `POST`/`PATCH`/`DELETE` command payload. Fails loudly on malformed data rather than persisting `undefined` or `""`.
  * `src/core/commandClient.js`: Single gateway for all `fetch()` calls to `/api/*` (with injectable `fetch` for 100% unit testability and lightweight `onSyncStatusChange` / `onCommandError` hooks wired in `src/main.js`). Designed specifically for `localhost` (<5ms round-trips):
    * Enforces the `bootState === "READY"` hydration lock before any write.
    * Uses `cache: "no-store"` and a short timeout (3–5s), with **no** offline mutation queue or retry/backoff storms—if `fetch()` fails, it fails fast into `OFFLINE_READONLY`.
    * Serializes in-flight mutations per resource key (e.g., `todos:123`, `notes:slug`) so rapid edits don't race `expectedUpdatedAt`.
    * Awaits server confirmation (`200`/`201`) before updating state on structural actions (`POST` create, `DELETE` soft-delete), and uses snapshot + rollback + conflict toast (`"Could not save — reload latest state"`) on `PATCH` failures (`409 Conflict` / `422` / `5xx`).
* **Strict Dirty Tracking:**
  * Replace timer/blur blind saves (`flushPendingIntentSave` / `flushPendingNoteSave`) with explicit `dirtyIds` / `isDirty` tracking. Tab switches, view changes, and blur events without actual edits trigger **zero** network requests.
* **Persistent Header Sync Badge:**
  * Always-visible indicator: `Saved`, `Saving...`, `Save Failed (Conflict)`, or `Offline / Read-Only — Writes Paused`.
* **Zero-Build Static Type Checking:**
  * Add `tsconfig.json` (`checkJs: true`, `strict: true`, `noEmit: true`, `noUncheckedIndexedAccess: true`) and `// @ts-check` + JSDoc across `cockpit-app/src/`. Run `tsc --noEmit` in CI and pre-commit.

### C. Local Dev Server Hardening (`dev_server.py`)
Bring `dev_server.py` to full parity with the hardened `PORT_CONTRACT.md` v2 so it serves both as a faithful local test harness and as the **reference implementation** for `server.py` (built by `work-Claude`):
* Bind strictly to `127.0.0.1` (localhost-only security boundary).
* Implement `POST`/`PATCH`/`DELETE` handlers for collections, sub-collections, singletons, and notes.
* Enforce `expectedUpdatedAt` (`409 Conflict`), empty-content protection (`422` unless `forceEmpty: true`), atomic temp-file + `os.replace()` writes, rolling `.bak` snapshots, and `.trash/` soft-delete for notes.

---

## 3. Testing, Coverage & Static Invariant Gates

* **100% Line & 100% Branch Coverage Gate (`node --test` + `c8`):**
  * Enforce `100%` lines and `100%` branches across `cockpit-app/src/core/` (specifically `contracts.js`, `commandClient.js`, `env.js`, `state.js`, `span.js`, `utils.js`, `richText.js`, `adapterLoader.js`).
* **Exhaustive Edge-Case Matrix (All Possible, Not Probable):**
  * Because `100%` coverage alone only proves existing branches ran—not that all failure modes were modeled—every new or modified module/endpoint requires an explicit **Edge-Case Matrix** with a dedicated unit test for every case:
    * `null`/`undefined` inputs, missing optional vs. required fields, and empty strings (`""`)
    * Duplicate IDs or colliding note slugs (`409`)
    * Rapid sequential edit race conditions on the same record
    * Stale `expectedUpdatedAt` conflicts (`409`) and rollback fidelity
    * Partial/malformed `GET` payloads, malformed JSON responses, and `422`/`5xx` server errors
    * Network timeouts, `ECONNREFUSED`, and write attempts while `bootState !== "READY"` (`OFFLINE_READONLY`)
* **Architectural Linter (`tests/unit/architecture.test.mjs`):**
  * Keep existing unidirectional import checks (`core/` → `integrations/` → `ui/` → `planes/`).
  * Add AST/regex checks ensuring `planes/` and `ui/` **never** call `fetch()` directly (except via `commandClient.js` / `jiraAdapter`) and **never** read/write domain `localStorage` keys.
* **Sanitization / Compliance Linter (`tests/unit/compliance.test.mjs` or script):**
  * Scan `cockpit-app/`, `PORT_CONTRACT.md`, `RELEASE_NOTES.md`, `docs/`, and `tests/` for banned work-specific terms, internal URLs, or local machine paths (`<local-home-dir>`, internal domains) before commit and in CI.
* **E2E Regression Suite (Playwright):**
  * Update `tests/e2e/` to verify: hydration lock & offline read-only banner, `409 Conflict` rollback + toast, zero network requests on clean blur/tab switch, note soft-delete to `.trash/`, and empty-note protection.
  * Remove or update stale `tests/static-server.mjs` (which currently points to `app/` and tests retired `"static"` mode).

---

## 4. GitHub Repository Configuration & CI/CD (Private Solo Repo, Pro)

With `pm-cockpit` as a **private** repo on **GitHub Pro**, standard Actions minutes are metered against your monthly allotment (so we keep CI lean with local verification first, `paths-ignore`, and `[skip ci]` on doc-only commits):

1. **Branch Protection Rules on `main`:**
   - **Require a pull request before merging** (even as a solo dev, PRs force the CI gate to run before `main` moves; set required approvals to `0` so you can merge your own PR once checks pass).
   - **Require status checks to pass before merging** + **Require branches to be up to date before merging** (`typecheck`, `compliance-lint`, `unit-coverage`, `e2e`).
   - **Require linear history** (squash or rebase merges only — keeps `git bisect` clean).
   - **Do not allow bypassing the above settings** (or keep bypass off by default so neither you nor an agent can accidentally push broken code to `main`).
   - **Block force pushes & branch deletions** on `main`.
2. **GitHub Security Settings:**
   - Enable **Secret Scanning** and **Push Protection** (prevents accidental credential/token pushes).
   - Enable **Dependabot alerts** (immediate security notifications) and configure `.github/dependabot.yml` to group `npm` `devDependencies` into a **single weekly PR** (`open-pull-requests-limit: 2`) so Dependabot stays quiet and doesn't burn Actions minutes.
3. **GitHub Actions CI (`.github/workflows/ci.yml`):**
   - Trigger on `pull_request` to `main` and `push` to `main` (with `paths-ignore: ['**.md', '.gitignore']` to avoid wasted runs on doc-only edits).
   - Jobs:
     1. `static-checks`: `npx tsc --noEmit` + compliance/sanitization linter.
     2. `unit-and-coverage`: `node --test` + `c8 --check-coverage --lines 100 --branches 100`.
     3. `e2e`: Playwright suite against `dev_server.py`.
4. **Release Tagging:**
   - Tag current `main` as `v1.0.0-legacy` before starting the refactor, and tag `v2.0.0` upon completing the hardened cutover.

---

## 5. Documentation & Agent Guardrails

### Documentation & Work-Drop Layout (`docs/work/`)
Separate home planning docs (`docs/HARDENING_PLAN.md`, `docs/REFACTOR_PROPOSAL.md`) from the work-drop bundle so deploying to `pm-cockpit-work` is a clean two-folder copy (`cockpit-app/` + `docs/work/`):

```text
docs/
├── HARDENING_PLAN.md          # Home planning (stays at home)
├── REFACTOR_PROPOSAL.md       # Home planning (stays at home)
└── work/                      # Drop into pm-cockpit-work/docs/
    ├── PORT_CONTRACT.md       # Moved from root (v2.0 contract)
    ├── RELEASE_NOTES.md       # Moved from root (Contract Impact + server.py checklist)
    └── CLAUDE.template.md     # Renamed from WORK_CLAUDE_TEMPLATE.md
```

* **[PORT_CONTRACT.md](../PORT_CONTRACT.md) → `docs/work/PORT_CONTRACT.md`:** Rewrite to `v2.0` covering granular endpoints, singleton vs. item routes, `updatedAt`/`expectedUpdatedAt`, error status codes (`400`, `404`, `409`, `422`), `forceEmpty`, and `.trash/` semantics; remove `"static"` `localStorage` fallback.
* **`docs/work/RELEASE_NOTES.md`:** Document `v2.0.0` with `Contract Impact: BREAKING` and explicit `server.py` rewrite checklist for `work-Claude`.
* **`docs/work/CLAUDE.template.md`:** Align with `v2.0` command handler expectations (atomic writes, `.bak` snapshots, `409` concurrency, `.trash/`).

### Work Deployment Workflow (Home → Work)
1. **Home:** Merge verified changes to `main` (all unit/coverage, `tsc`, compliance, and E2E gates green) and tag the release.
2. **Download:** On the work laptop, download the `pm-cockpit` repository zip from GitHub (via your read-only work GitHub account).
3. **Two-Folder Drop:** Copy `cockpit-app/` → `pm-cockpit-work/cockpit-app/` and `docs/work/` → `pm-cockpit-work/docs/` (replacing previous versions). Permanent work files (`server.py`, `cockpit.config.json`, `CLAUDE.md`, and `$COCKPIT_HOME` overrides) stay untouched.
4. **Work Adapter Sync:** Run `/cockpit-new-build` with `work-Claude`:
   - Reads `docs/RELEASE_NOTES.md` first.
   - If `Contract Impact: NONE`, no backend changes are needed.
   - If `ADDITIVE` or `BREAKING`, reads `docs/PORT_CONTRACT.md`, updates `server.py`, and verifies `/health`, `/api/env`, and affected `/api/*` endpoints.

### Agent & Process Guardrails
* **Update [AGENTS.md](../AGENTS.md):**
  - Replace `flushPendingIntentSave()` / `flushPendingNoteSave()` guidance with strict `dirtyIds` / `isDirty` rules.
  - Mandate `// @ts-check` + `tsc --noEmit`, `contracts.js` validation on all new/modified endpoints, and `100%` coverage on `core/`.
  - Require an **Edge-Case Matrix** in every non-trivial PR description.
  - Explicitly forbid `localStorage` for domain data and direct `fetch()` in `planes/`.
* **Add `.github/pull_request_template.md`:**
  - Checklist: `tsc --noEmit` passed, `100%` core coverage passed, `E2E` passed, `PORT_CONTRACT.md` & `RELEASE_NOTES.md` updated, Edge-Case Matrix table filled out, Sanitization check passed.
* **Local Pre-Commit Hook (optional `.githooks/pre-commit`):**
  - Runs `tsc --noEmit`, unit tests, and sanitization linter locally before any commit leaves your machine.

---

## 6. Recommended Phased Execution Order

1. **Phase 0 — Audit, Tag & Baseline:** Tag `v1.0.0-legacy`, audit repo/history for leaks, install `typescript` + `c8`, add `tsconfig.json` & `.github/workflows/ci.yml`, configure GitHub branch protection & secret scanning.
2. **Phase 1 — Contract & `dev_server.py`:** Finalize `PORT_CONTRACT.md` v2 and implement granular `POST`/`PATCH`/`DELETE`, `expectedUpdatedAt` (`409`), `.bak` snapshots, and `.trash/` in `dev_server.py` with Python tests.
3. **Phase 2 — Core Hardening (`src/core/`):** Build `contracts.js`, `commandClient.js`, hydration lock (`bootState`), header sync badge, retire `folderSync.js` & domain `localStorage`, and hit `100%` line/branch coverage + `// @ts-check`.
4. **Phase 3 — Plane-by-Plane Migration:** Migrate `notes` and `todos` first (highest data-loss risk), then `intent`, `discovery`, `problems`, `ideas`, `jira`, `profile`/`prefs` — removing `flushPending*` blind saves in favor of `dirtyIds`.
5. **Phase 4 — Full Verification & Cutover:** Update `AGENTS.md`, `docs/work/RELEASE_NOTES.md`, and `docs/work/CLAUDE.template.md`, run full Playwright E2E + 100% coverage + compliance lint, merge to `main`, and tag `v2.0.0`.
