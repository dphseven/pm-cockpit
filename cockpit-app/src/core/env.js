// @ts-check
/**
 * @fileoverview Host environment configuration (`GET /api/env` + `window.CockpitEnv`)
 * and relative asset resolution. All domain HTTP requests use `commandClient.js`.
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - `SCRIPT_BASE_URL` relies on `window.__COCKPIT_BASE_URL__` (set by `app.js` shim) with
 *   an `import.meta.url` fallback so subpaths resolve `reference-data/` cleanly.
 * - Do not put Jira-specific fetch/auth/mapping logic here; that belongs in `/adapters/jiraAdapter.js`.
 */

const SCRIPT_BASE_URL =
  (typeof window !== "undefined" && /** @type {any} */ (window).__COCKPIT_BASE_URL__) ||
  new URL("../..", import.meta.url).href;

const DEFAULT_ENV = {
  mode: "standalone",
  envLabel: "",
  assetBasePath: "",
  piCalendarUrl: "",
  jira: null,
  capabilities: {
    folderSync: false,
    jiraSync: true,
  },
  onInit: null,
};

const win = typeof window !== "undefined" ? /** @type {any} */ (window) : null;
const preloadedEnv =
  win && win.CockpitEnv && typeof win.CockpitEnv === "object"
    ? { ...win.CockpitEnv }
    : {};

export const ENV = Object.assign({}, DEFAULT_ENV, preloadedEnv, {
  capabilities: Object.assign({}, DEFAULT_ENV.capabilities, preloadedEnv.capabilities || {}),
});

if (win) {
  win.CockpitEnv = ENV;
}

let apiAvailable = false;

/** @returns {boolean} */
export function isApiAvailable() {
  return apiAvailable;
}

/** @param {boolean} val */
export function setApiAvailableForTests(val) {
  apiAvailable = Boolean(val);
}

/**
 * @param {string} relPath
 * @returns {string}
 */
export function resolveAssetUrl(relPath) {
  const cleanRel = String(relPath || "").replace(/^\/+/, "");
  if (ENV.assetBasePath) {
    const base = String(ENV.assetBasePath).replace(/\/+$/, "");
    return `${base}/${cleanRel}`;
  }
  return new URL(cleanRel, SCRIPT_BASE_URL).href;
}

export async function loadEnvFromServer() {
  if (typeof fetch !== "function" || (win && win.location?.protocol === "file:")) {
    apiAvailable = false;
    ENV.mode = "offline";
    ENV.capabilities.folderSync = false;
    return ENV;
  }
  try {
    const resp = await fetch(resolveAssetUrl("api/env"), { cache: "no-store" });
    if (!resp.ok) {
      apiAvailable = false;
      ENV.mode = "offline";
      ENV.capabilities.folderSync = false;
      return ENV;
    }
    const serverEnv = await resp.json();
    apiAvailable = true;
    if (serverEnv && typeof serverEnv === "object") {
      const mergedCaps = Object.assign(
        {},
        DEFAULT_ENV.capabilities,
        serverEnv.capabilities || {},
        preloadedEnv.capabilities || {}
      );
      Object.assign(ENV, DEFAULT_ENV, serverEnv, preloadedEnv, { capabilities: mergedCaps });
    }
    return ENV;
  } catch {
    apiAvailable = false;
    ENV.mode = "offline";
    ENV.capabilities.folderSync = false;
    return ENV;
  }
}

export function applyEnvironmentUi() {
  if (typeof document === "undefined") return;
  if (ENV.envLabel) {
    const brandText = document.querySelector(".brand-text");
    if (brandText && !document.getElementById("cockpit-env-badge")) {
      const badge = document.createElement("span");
      badge.id = "cockpit-env-badge";
      badge.className = "env-badge";
      badge.textContent = ENV.envLabel;
      brandText.appendChild(badge);
    }
  }
  const btn = document.getElementById("btn-connect-folder");
  const statusText = document.getElementById("sidebar-folder-status");

  if (apiAvailable) {
    if (btn) {
      btn.classList.remove("hidden");
      btn.classList.add("connected");
      btn.title = "Connected via HTTP Command Port";
    }
    if (statusText) {
      statusText.textContent = ENV.envLabel ? `Connected · ${ENV.envLabel}` : "Connected · Local Server";
    }
  } else {
    if (btn) {
      btn.classList.remove("connected");
      btn.title = "Server offline — Read-Only mode";
    }
    if (statusText) {
      statusText.textContent = "Offline · Read-Only";
    }
  }
}
