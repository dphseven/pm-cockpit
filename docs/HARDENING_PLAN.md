# PM Cockpit — Command Boundary & Production Hardening Plan

> **Why We Are Doing This:** This refactoring is prompted by a near-catastrophic production data loss incident where whole-collection overwrites and a shadow local datastore wiped a full day of live notes when reconnecting to the primary cloud-synced drive. Because real career stakes rely on this system, we are replacing vibe-coded assumptions with strict command boundaries, 100% test coverage, and zero-data-loss invariants.

## 1. Sharpening Responsibility Boundaries (Command-Driven Port)

### The Core Shift: Stop Whole-Collection `PUT` Overwrites

* **The Old (Unsafe) Model:** `cockpit-app/` kept entire collections in memory and sent `PUT /api/collection/<name>` with the whole array—meaning any stale tab, failed load, or empty state wiped real files on disk
* **The New (Safe) Model:** `cockpit-app/` is strictly a **View + Command Issuer**, and `server.py` (managed by work-Claude) is the **Authoritative State & Command Handler**

### Explicit Responsibility Split

| Responsibility           | `cockpit-app/` (Home Frontend)                                                                    | `server.py` (Work Adapter)                                                                                                                        |
| :----------------------- | :------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Reads (`GET`)**        | Requests current state via `GET /api/collection/<name>` and `GET /api/notes`                      | Reads authoritative files (`personalDataDir` / `teamBrainDir`), normalizes schema, returns JSON                                                   |
| **Writes (Commands)**    | Issues **granular, explicit commands** (`POST`/`PATCH`/`DELETE`) for the exact user action        | Validates the command, loads the latest file from disk, applies the delta, creates a backup snapshot, and writes atomically                       |
| **Concurrency & Safety** | Sends `expectedUpdatedAt` (optimistic concurrency) and **never** sends full-collection overwrites | Rejects stale writes (`409 Conflict`), rejects accidental blank-content overwrites unless `forceEmpty: true`, and refuses shadow local datastores |
| **Storage Location**     | Zero awareness of file paths, cloud sync folders, or shared team repos                            | Sole owner of path resolution, `cockpit.config.json` validation, and non-destructive shared-repo field preservation                               |

### Granular Command Contract (Replacing Whole-Collection `PUT`)

Instead of `PUT /api/collection/todos` with 50 items, `cockpit-app/` sends explicit intent commands:

* `POST /api/collection/<name>/items` — Create a single item (server validates required fields & assigns/verifies `id`)
* `PATCH /api/collection/<name>/items/<id>` — Update specific changed fields on a single item (with `expectedUpdatedAt` check)
* `DELETE /api/collection/<name>/items/<id>` — Explicit user-initiated deletion of one item (never triggered implicitly on blur or boot)
* **For Markdown Notes (`/api/notes`):**
  * `POST /api/notes` — Create a new note (fails with `409` if slug already exists)
  * `PATCH /api/notes/<slug>` — Save edited content **only** when `isDirty === true`, sending `expectedUpdatedAt` and refusing empty `content` unless explicitly confirmed
  * `DELETE /api/notes/<slug>` — Explicit Delete button action only (moves file to `.trash/` on the server rather than hard `rm`)

## 2. Hardening `cockpit-app/` from Vibe-Coded to Production-Grade

### A. Architectural & State Guards (Preventing Data Loss at the Source)

* **Hydration Lock:** Block all write/command requests until initial `GET` hydration succeeds (`bootState === "READY"`). If boot fails or runs offline, enter explicit **Read-Only / Offline Banner** mode rather than silently falling back to empty `localStorage` that could later overwrite real data
* **Strict Dirty Tracking:** Replace timer/blur blind saves with explicit `dirtyIds` tracking—a view, tab switch, or blur event with zero user keystrokes triggers **zero** network requests
* **Optimistic UI with Rollback & Conflict Toast:** Apply the user's command in UI state, send the granular command to `server.py`, and if the server returns `409 Conflict` or `4xx/5xx`, roll back the UI state and surface a clear toast (`"Could not save — reload latest state"`)
* **Visible Sync & Write Status:** Display a persistent status badge in the header (`Saved`, `Saving...`, or `Offline / Read-Only — Writes Paused`) so disconnected or failed states are immediately unmistakable
* **Runtime Boundary Validation (`src/core/contracts.js`):** Validate every outbound command payload before it leaves the browser and every inbound `GET` payload before it enters state—failing loudly rather than silently writing `undefined` or `""` to disk

### B. Static Analysis & Architectural Invariant Enforcement

* **Strict Zero-Build Type Checking:** Enable `// @ts-check` with JSDoc annotations across `cockpit-app/src/` and run `tsc --noEmit` in CI to catch null/undefined dereferences and shape mismatches without adding a bundler
* **Automated Module Layering Tests:** Parse ES module imports in unit tests to enforce strict unidirectional dependencies (`core/` never imports `planes/`, `planes/` never call `fetch()` directly outside the command client)
* **Automated Sanitization / Compliance Linter:** Run a CI check scanning `cockpit-app/`, `PORT_CONTRACT.md`, `RELEASE_NOTES.md`, and `docs/` for banned work-specific terms, internal URLs, or local file paths so sensitive context can never leak into the home repo

### C. Hardcore Testing & Coverage Standard (100% Line & Branch)

* **100% Line & 100% Branch Coverage Gate:** Configure Node test runner + `c8` with hard `100%` line and `100%` branch thresholds across `cockpit-app/src/core/` and command client modules—any drop below 100% fails the build
* **Exhaustive Edge-Case Identification (All Possible, Not Probable):** Every code change requires an **Edge-Case Matrix** covering null/undefined inputs, empty strings, duplicate IDs, race conditions, stale `expectedUpdatedAt` conflicts, partial `GET` payloads, network timeouts, and malformed JSON—with a corresponding unit test for every single case

