# `window.CockpitEnv` Adapter Contract

`pm-cockpit` is designed to operate as a **read-only upstream core** (`external-pm-cockpit`) that can run either standalone (`index.html` directly) or mounted inside a sibling wrapper repository (`internal-pm-cockpit`) without modifying files in `pm-cockpit`.

---

## Integration Overview

In wrapper mode, `internal-pm-cockpit/index.html` defines `window.CockpitEnv` **before** loading `app.js`:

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
| `proxyUrl` | `string` | Local proxy endpoint (e.g. `"/jira-proxy"`). When set, all Jira `fetch` calls route to `proxyUrl` with the target Jira REST URL in the `X-Jira-Target` header. |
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
