import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ENV,
  resolveAssetUrl,
  fetchCollection,
  saveCollection,
  setApiAvailableForTests,
} from "../../cockpit-app/src/core/env.js";

describe("core/env", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
    ENV.assetBasePath = "";
    ENV.mode = "standalone";
    setApiAvailableForTests(false);
  });

  it("resolveAssetUrl uses assetBasePath when configured", () => {
    ENV.assetBasePath = "https://cdn.example.com/cockpit/";
    assert.equal(
      resolveAssetUrl("/reference-data/pi-calendar.json"),
      "https://cdn.example.com/cockpit/reference-data/pi-calendar.json"
    );
  });

  it("resolveAssetUrl resolves relative to module root when assetBasePath is empty", () => {
    const url = resolveAssetUrl("reference-data/pi-calendar.json");
    assert.match(url, /reference-data\/pi-calendar\.json$/);
  });

  it("fetchCollection / saveCollection falls back to localStorage when API is unavailable", async () => {
    await saveCollection("todos", [{ id: "1" }], "pm_cockpit_todos_v1");
    const loaded = await fetchCollection("todos", "pm_cockpit_todos_v1");
    assert.deepEqual(loaded, [{ id: "1" }]);
  });

  it("fetchCollection / saveCollection uses HTTP Port without dual-writing localStorage when API is active", async () => {
    setApiAvailableForTests(true);
    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url: String(url), method: opts.method || "GET", body: opts.body });
      if ((opts.method || "GET") === "PUT") {
        return { ok: true, status: 200, json: async () => ({ status: "ok" }) };
      }
      return { ok: true, status: 200, json: async () => [{ id: "from-api" }] };
    };
    try {
      const loaded = await fetchCollection("ideas", "pm_cockpit_ideas_v1");
      assert.deepEqual(loaded, [{ id: "from-api" }]);
      const ok = await saveCollection("ideas", [{ id: "saved" }], "pm_cockpit_ideas_v1");
      assert.equal(ok, true);
      assert.equal(globalThis.localStorage.getItem("pm_cockpit_ideas_v1"), null);
      assert.equal(calls.length, 2);
      assert.match(calls[0].url, /api\/collection\/ideas$/);
      assert.equal(calls[1].method, "PUT");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
