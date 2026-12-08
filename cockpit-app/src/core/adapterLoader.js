/**
 * @fileoverview Resilient Jira adapter loader: initializes `window.CockpitCore`,
 * dynamically imports `/adapters/jiraAdapter.js` inside a `try/catch`, and falls
 * back (whole-module or per-method) to `src/integrations/jiraAdapter.default.js`.
 *
 * Guidelines & Agent Considerations:
 * - `core/` must not statically import from `integrations/`, `ui/`, or `planes/`.
 *   Default adapter fallback is loaded dynamically via `resolveAssetUrl(...)`.
 * - External adapters in `~/.pm-cockpit/adapters/` should read `window.CockpitCore`
 *   (`ENV`, `normalizeSpanInput`) instead of importing `../src/core/*` paths.
 */

import { ENV, resolveAssetUrl } from "./env.js";
import { normalizeSpanInput } from "./span.js";

let adapterPromise = null;
let adapterStatus = {
  state: "ok",
  message: "",
  error: null,
  missingMethods: [],
};

export function initCockpitCore() {
  const core = { ENV, normalizeSpanInput };
  if (typeof globalThis !== "undefined") {
    globalThis.CockpitCore = core;
  }
  if (typeof window !== "undefined") {
    window.CockpitCore = core;
  }
  return core;
}

export function getAdapterStatus() {
  return {
    ...adapterStatus,
    missingMethods: [...adapterStatus.missingMethods],
  };
}

export function resetAdapterLoaderForTests() {
  adapterPromise = null;
  adapterStatus = { state: "ok", message: "", error: null, missingMethods: [] };
}

export function loadJiraAdapter() {
  if (adapterPromise) return adapterPromise;

  adapterPromise = (async () => {
    initCockpitCore();

    const defaultMod = await import(resolveAssetUrl("src/integrations/jiraAdapter.default.js"));
    const customUrl = resolveAssetUrl("adapters/jiraAdapter.js");

    let customMod = null;
    try {
      customMod = await import(customUrl);
    } catch (err) {
      console.warn(
        `[pm-cockpit] Failed to load custom Jira adapter (${customUrl}); falling back to built-in default adapter.`,
        err
      );
      adapterStatus = {
        state: "fallback",
        message: "Custom Jira adapter failed to load — using built-in default adapter.",
        error: err?.message || String(err),
        missingMethods: [],
      };
      return { ...defaultMod };
    }

    const merged = { ...customMod };
    const missingMethods = [];

    for (const [key, val] of Object.entries(defaultMod)) {
      if (typeof val === "function" && typeof merged[key] !== "function") {
        merged[key] = val;
        missingMethods.push(key);
      }
    }

    if (missingMethods.length > 0) {
      console.warn(
        `[pm-cockpit] Custom Jira adapter is missing method(s) (${missingMethods.join(", ")}); using built-in default fallback for those methods.`
      );
      adapterStatus = {
        state: "degraded",
        message: `Custom Jira adapter is missing ${missingMethods.join(", ")} — using built-in fallback for missing method(s).`,
        error: null,
        missingMethods,
      };
    } else {
      adapterStatus = {
        state: "ok",
        message: "",
        error: null,
        missingMethods: [],
      };
    }

    return merged;
  })();

  return adapterPromise;
}
