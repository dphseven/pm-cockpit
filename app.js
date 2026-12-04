/**
 * @fileoverview Entrypoint loader shim for PM Cockpit (zero-build ES module bootstrap).
 *
 * Guidelines & Agent Considerations:
 * - Preserves backward compatibility with `<script defer src="app.js">` in `index.html`
 *   and external wrapper pages (which may load `../app.js` and inject `window.CockpitEnv`).
 * - Captures `document.currentScript.src` into `window.__COCKPIT_BASE_URL__` before
 *   dynamically importing `src/main.js` (since `document.currentScript` is null inside ES modules).
 * - Do not add application logic here; keep this file strictly as the module bootstrap shim.
 */

/* PM Cockpit — Pure HTML/JS/CSS Operating Plane (No build step required) */

(function () {
  var base =
    typeof document !== "undefined" && document.currentScript && document.currentScript.src
      ? new URL(".", document.currentScript.src).href
      : "";
  if (typeof window !== "undefined" && base) {
    window.__COCKPIT_BASE_URL__ = base;
  }
  import(base ? new URL("src/main.js", base).href : "./src/main.js").catch(function (err) {
    console.error("Failed to load PM Cockpit modules:", err);
  });
})();
