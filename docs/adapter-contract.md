# `window.CockpitEnv` & Runtime Adapter Contract

`pm-cockpit` isolates all browser runtime assets inside `app/` (`app/index.html`, `app/styles.css`, `app/app.js`, `app/reference-data/`, `app/src/`, `app/server.py`). It can run either standalone via `python app/server.py` or mounted inside a sibling wrapper repository (`internal-pm-cockpit`) without modifying files in `app/`.

---

## External Adapter & Reference Data Overrides (`/adapters/*`, `/reference-data/*`)

When running via `python app/server.py`, the app dynamically loads `/adapters/jiraAdapter.js` via `app/src/core/adapterLoader.js` instead of importing a hardcoded file inside `app/`:

1. `app/server.py` first checks `$COCKPIT_HOME/adapters/jiraAdapter.js` (defaulting to `~/.pm-cockpit/adapters/jiraAdapter.js`).
2. If no external override exists, it falls back to `app/src/integrations/jiraAdapter.default.js`. If the external override fails to load or omits any exported method, `adapterLoader.js` falls back cleanly to `jiraAdapter.default.js` (whole-module or per-method) and shows a non-blocking banner in the Jira plane/settings.
3. External adapters should read `window.CockpitCore` (`{ ENV, normalizeSpanInput }`), initialized before the adapter loads, rather than importing `../src/core/*` relative paths.
4. Work-specific Jira customizations (custom fields, PAT/cookie auth, corporate proxy routing via `POST /proxy`) should live in `~/.pm-cockpit/adapters/jiraAdapter.js`, following the exports and normalized `JiraIssue` shape in `app/src/integrations/jiraAdapter.default.js`.
5. `GET /reference-data/<filename>` (e.g., `pi-calendar.json`) also resolves from `$COCKPIT_HOME/reference-data/<filename>` first before falling back to `app/reference-data/<filename>`.

### Standalone Proxy (`POST /proxy` on `app/server.py`)

When running standalone via `python app/server.py`, route Jira API requests through `POST /proxy` with a JSON body:

```json
{
  "url": "https://jira.example.internal/rest/api/2/search?...",
  "method": "GET",
  "headers": { "Authorization": "Bearer <PAT>", "Accept": "application/json" },
  "body": null
}
```

On Windows, `app/server.py` automatically loads the Windows `ROOT` and `CA` certificate stores (and honors `COCKPIT_CA_BUNDLE` / `SSL_CERT_FILE`, `COCKPIT_INSECURE_SSL=1`, and `COCKPIT_DIRECT_PROXY=1`).

---

## Wrapper Integration Overview

In wrapper mode, `internal-pm-cockpit/index.html` defines `window.CockpitEnv` **before** loading `app/app.js` (e.g., mounted at `/external/app.js`):

```html
<link rel="stylesheet" href="/external/styles.css" />
<script>
  window.CockpitEnv = {
    mode: "internal",
    envLabel: "Work Mode",
    jira: {
      proxyUrl: "/jira-proxy",
      defaultBaseUrl: "https://jira.example.internal",
      defaultApiMode: "v2-token",
    },
    capabilities: {
      folderSync: false,
    },
    onInit: function (ctx) {
      // Optional post-boot hook (e.g., hydrate from local Python API)
    },
  };
</script>
<script defer src="/external/app.js"></script>
```

If `window.CockpitEnv` is omitted or partially specified, `app.js` merges it with safe defaults so standalone behavior is preserved 100%.

---

## Configuration Schema

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `string` | `"standalone"` | Environment identifier (e.g. `"standalone"`, `"internal"`). |
| `envLabel` | `string` | `""` | Optional badge text rendered next to the sidebar brand name (`#cockpit-env-badge`). |
| `assetBasePath` | `string` | `""` | Explicit base URL/path for static assets (e.g. `"/external/"`). When omitted, `app.js` auto-resolves relative assets against `document.currentScript.src`. |
| `piCalendarUrl` | `string` | `""` | Explicit URL for `reference-data/pi-calendar.json`. Overrides `assetBasePath` / script-relative resolution. |
| `capabilities.folderSync` | `boolean` | `true` | Set to `false` to hide the File System Access API folder sync pill (`#btn-connect-folder`) and reconnect banner, and skip auto-reconnect. |
| `capabilities.jiraSync` | `boolean` | `true` | Feature flag exposed for wrapper integrations. |
| `storage` | `object \| null` | `null` | Optional persistence hooks (see below). |
| `jira` | `object \| null` | `null` | Optional Jira integration overrides (see below). |
| `onInit` | `function \| null` | `null` | Optional lifecycle callback invoked at the end of `init(appContext)`. |

---

## Asset & Path Resolution

When `app.js` is mounted under a subpath (such as `/external/app.js` while the wrapper `index.html` is served at `/`):

1. If `CockpitEnv.piCalendarUrl` is set, `loadPiCalendar()` fetches that exact URL.
2. Else if `CockpitEnv.assetBasePath` is set, `resolveAssetUrl("reference-data/pi-calendar.json")` joins `assetBasePath` + `"reference-data/pi-calendar.json"`.
3. Else `app.js` resolves `"reference-data/pi-calendar.json"` relative to its own `document.currentScript.src` directory (e.g. `/external/app.js` → `/external/reference-data/pi-calendar.json`).

---

## Storage Hooks (`CockpitEnv.storage`)

Domains persisted by `app.js`: `"intent"`, `"todos"`, `"notes"`, `"jira"`, `"profile"`, `"prefs"`.

| Hook / Flag | Signature | Behavior |
| :--- | :--- | :--- |
| `loadState` (alias `load`) | `(domain, storageKey) => object \| null` | Called synchronously during domain load. Return a parsed object to override `localStorage`, or `null`/`undefined` to fall back to `localStorage`. |
| `saveState` (alias `save`) | `(domain, data, storageKey) => Promise<void> \| void` | Called on every domain persistence write (in addition to `localStorage` unless `skipLocalStorage: true`). |
| `skipLocalStorage` | `boolean` | When `true`, skips `localStorage.setItem(...)` writes during `writeDomainStorage`. |

---

## Jira Integration Hooks (`CockpitEnv.jira`)

| Property | Type | Description |
| :--- | :--- | :--- |
| `proxyUrl` | `string` | *(Legacy / external wrapper hosts only)* Local proxy endpoint (e.g. `"/jira-proxy"`). When set, `jiraAdapter.default.js` sends the target Jira REST URL in the `X-Jira-Target` header. For standalone `app/server.py`, use `POST /proxy` with a JSON body `{ url, method, headers, body }` instead. |
| `fetch` | `(url, options, jiraConfig) => Promise<Response>` | Full custom fetch adapter; takes precedence over `proxyUrl` when provided. |
| `defaultBaseUrl` | `string` | Default Jira base URL used when no `baseUrl` is saved in `jiraState.config`. |
| `defaultApiMode` | `string` | Default API mode (`"v2-token"`, `"v3-cloud"`, etc.) when unset. |
| `defaultJql` | `string` | Default JQL query when unset. |

---

## Lifecycle Hook (`CockpitEnv.onInit(appContext)`)

Called once at the end of `init()` with:

- `appContext.env`: The resolved `window.CockpitEnv` object.
- `appContext.getState()`: Returns `{ intent, todos, notes, jira, profile }`.
- `appContext.switchView(viewName)`: Programmatically switches the active view (`"intent"`, `"roadmap"`, `"todos"`, `"notes"`, `"jira"`, `"settings"`).
- `appContext.reloadAll()`: Re-reads all domains via `readDomainStorage` and re-renders the UI (useful after async backend hydration).
