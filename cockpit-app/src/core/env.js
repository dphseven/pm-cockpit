/**
 * @fileoverview Host environment configuration (`GET /api/env` + `window.CockpitEnv`),
 * relative asset resolution, and HTTP Collection Port persistence (`/api/collection/*`,
 * `/api/notes/*`) with passive `localStorage` fallback when offline/static.
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - `SCRIPT_BASE_URL` relies on `window.__COCKPIT_BASE_URL__` (set by `app.js` shim) with
 *   an `import.meta.url` fallback so subpaths resolve `reference-data/` cleanly.
 * - Do not put Jira-specific fetch/auth/mapping logic here; that belongs in `/adapters/jiraAdapter.js`.
 */

const SCRIPT_BASE_URL =
  (typeof window !== "undefined" && window.__COCKPIT_BASE_URL__) ||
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

const preloadedEnv =
  typeof window !== "undefined" && window.CockpitEnv && typeof window.CockpitEnv === "object"
    ? { ...window.CockpitEnv }
    : {};

export const ENV = Object.assign({}, DEFAULT_ENV, preloadedEnv, {
  capabilities: Object.assign({}, DEFAULT_ENV.capabilities, preloadedEnv.capabilities || {}),
});

if (typeof window !== "undefined") {
  window.CockpitEnv = ENV;
}

let apiAvailable = false;

export function isApiAvailable() {
  return apiAvailable;
}

export function setApiAvailableForTests(val) {
  apiAvailable = Boolean(val);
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

export async function loadEnvFromServer() {
  if (typeof fetch !== "function" || (typeof window !== "undefined" && window.location?.protocol === "file:")) {
    apiAvailable = false;
    ENV.mode = "static";
    ENV.capabilities.folderSync = true;
    return ENV;
  }
  try {
    const resp = await fetch(resolveAssetUrl("api/env"), { cache: "no-store" });
    if (!resp.ok) {
      apiAvailable = false;
      if (!preloadedEnv.mode) ENV.mode = "static";
      if (preloadedEnv.capabilities?.folderSync === undefined) {
        ENV.capabilities.folderSync = true;
      }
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
    if (!preloadedEnv.mode) ENV.mode = "static";
    if (preloadedEnv.capabilities?.folderSync === undefined) {
      ENV.capabilities.folderSync = true;
    }
    return ENV;
  }
}

function readLocalFallback(storageKey) {
  if (!storageKey || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalFallback(storageKey, data) {
  if (!storageKey || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(data, null, 2));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchCollection(name, storageKey = "") {
  if (apiAvailable && typeof fetch === "function") {
    try {
      const resp = await fetch(resolveAssetUrl(`api/collection/${encodeURIComponent(name)}`), {
        cache: "no-store",
      });
      if (resp.ok) {
        return await resp.json();
      }
      if (resp.status !== 404) {
        console.warn(`GET /api/collection/${name} returned ${resp.status}`);
      }
    } catch (err) {
      console.warn(`GET /api/collection/${name} failed; falling back to localStorage:`, err);
    }
  }
  return readLocalFallback(storageKey);
}

export async function saveCollection(name, data, storageKey = "") {
  if (apiAvailable && typeof fetch === "function") {
    try {
      const resp = await fetch(resolveAssetUrl(`api/collection/${encodeURIComponent(name)}`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data, null, 2),
      });
      if (resp.ok) return true;
      console.warn(`PUT /api/collection/${name} returned ${resp.status}`);
      return false;
    } catch (err) {
      console.warn(`PUT /api/collection/${name} failed:`, err);
      return false;
    }
  }
  writeLocalFallback(storageKey, data);
  return true;
}

export async function fetchNotesIndex() {
  if (!apiAvailable || typeof fetch !== "function") return null;
  try {
    const resp = await fetch(resolveAssetUrl("api/notes"), { cache: "no-store" });
    if (!resp.ok) return null;
    const list = await resp.json();
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

export async function fetchNote(slug) {
  if (!apiAvailable || typeof fetch !== "function") return null;
  try {
    const resp = await fetch(resolveAssetUrl(`api/notes/${encodeURIComponent(slug)}`), {
      cache: "no-store",
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function saveNote(slug, payload) {
  if (!apiAvailable || typeof fetch !== "function") return null;
  try {
    const resp = await fetch(resolveAssetUrl(`api/notes/${encodeURIComponent(slug)}`), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function deleteNote(slug) {
  if (!apiAvailable || typeof fetch !== "function") return false;
  try {
    const resp = await fetch(resolveAssetUrl(`api/notes/${encodeURIComponent(slug)}`), {
      method: "DELETE",
    });
    return resp.ok;
  } catch {
    return false;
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
  const btn = document.getElementById("btn-connect-folder");
  const statusText = document.getElementById("sidebar-folder-status");
  const banner = document.getElementById("folder-reconnect-banner");

  if (apiAvailable) {
    if (btn) {
      btn.classList.remove("hidden");
      btn.classList.add("connected");
      btn.title = "Connected via HTTP Collection Port";
    }
    if (statusText) {
      statusText.textContent = ENV.envLabel ? `Connected · ${ENV.envLabel}` : "Connected · Local Server";
    }
    if (banner) banner.classList.add("hidden");
  } else if (ENV.capabilities && ENV.capabilities.folderSync === false) {
    if (btn) btn.classList.add("hidden");
    if (banner) banner.classList.add("hidden");
  }
}
