/**
 * @fileoverview Host environment configuration (`window.CockpitEnv`), relative asset
 * resolution, and pluggable domain storage (`localStorage` + optional external adapter).
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - `SCRIPT_BASE_URL` relies on `window.__COCKPIT_BASE_URL__` (set by `app.js` shim) with
 *   an `import.meta.url` fallback so wrapper pages at subpaths resolve `reference-data/` cleanly.
 * - Do not put Jira-specific fetch/auth/mapping logic here; that belongs in `/adapters/jiraAdapter.js` (default: `src/integrations/jiraAdapter.default.js`).
 */

const SCRIPT_BASE_URL =
  (typeof window !== "undefined" && window.__COCKPIT_BASE_URL__) ||
  new URL("../..", import.meta.url).href;

const DEFAULT_ENV = {
  mode: "standalone",
  envLabel: "",
  assetBasePath: "",
  piCalendarUrl: "",
  storage: null,
  jira: null,
  capabilities: {
    folderSync: true,
    jiraSync: true,
  },
  onInit: null,
};

const incomingEnv = (typeof window !== "undefined" && window.CockpitEnv) || {};
export const ENV = Object.assign({}, DEFAULT_ENV, incomingEnv, {
  capabilities: Object.assign({}, DEFAULT_ENV.capabilities, incomingEnv.capabilities || {}),
});

if (typeof window !== "undefined") {
  window.CockpitEnv = ENV;
}

export function resolveAssetUrl(relPath) {
  const cleanRel = String(relPath || "").replace(/^\/+/, "");
  if (ENV.assetBasePath) {
    const base = String(ENV.assetBasePath).replace(/\/+$/, "");
    return `${base}/${cleanRel}`;
  }
  if (SCRIPT_BASE_URL) {
    return new URL(cleanRel, SCRIPT_BASE_URL).href;
  }
  return cleanRel;
}

export function readDomainStorage(domain, storageKey) {
  const loader = ENV.storage && (ENV.storage.loadState || ENV.storage.load);
  if (typeof loader === "function") {
    try {
      const externalVal = loader(domain, storageKey);
      if (externalVal !== null && externalVal !== undefined) {
        return externalVal;
      }
    } catch (err) {
      console.warn(`CockpitEnv.storage load failed for "${domain}":`, err);
    }
  }
  const raw = localStorage.getItem(storageKey);
  return raw ? JSON.parse(raw) : null;
}

export async function writeDomainStorage(domain, data, storageKey) {
  if (!(ENV.storage && ENV.storage.skipLocalStorage)) {
    localStorage.setItem(storageKey, JSON.stringify(data, null, 2));
  }
  const saver = ENV.storage && (ENV.storage.saveState || ENV.storage.save);
  if (typeof saver === "function") {
    try {
      await saver(domain, data, storageKey);
    } catch (err) {
      console.warn(`CockpitEnv.storage save failed for "${domain}":`, err);
    }
  }
}

export function applyEnvironmentUi() {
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
  if (ENV.capabilities && ENV.capabilities.folderSync === false) {
    const btn = document.getElementById("btn-connect-folder");
    const banner = document.getElementById("folder-reconnect-banner");
    if (btn) btn.classList.add("hidden");
    if (banner) banner.classList.add("hidden");
  }
}
