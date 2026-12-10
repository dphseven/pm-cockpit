import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ui,
  getBootState,
  setBootState,
  applyViewPrefs,
  loadViewPrefs,
  saveViewPrefs,
} from "../../cockpit-app/src/core/state.js";
import { setApiAvailableForTests } from "../../cockpit-app/src/core/env.js";

describe("core/state", () => {
  beforeEach(() => {
    setBootState("BOOTING");
    setApiAvailableForTests(false);
  });

  it("manages bootState transitions and rejects invalid states", () => {
    assert.equal(getBootState(), "BOOTING");
    assert.equal(setBootState("READY"), "READY");
    assert.equal(getBootState(), "READY");
    assert.equal(setBootState("OFFLINE_READONLY"), "OFFLINE_READONLY");
    assert.throws(() => setBootState(/** @type {any} */ ("INVALID")), /Invalid bootState/);
  });

  it("applyViewPrefs applies valid fields and ignores invalid/non-object inputs", () => {
    applyViewPrefs(null);
    applyViewPrefs({
      intentCompact: true,
      intentGroupByProduct: true,
      intentGroupByStage: true,
      roadmapCompressed: true,
      roadmapShowDone: false,
      roadmapGroupByProduct: true,
      todoSortMode: "urgency",
    });
    assert.equal(ui.intentCompact, true);
    assert.equal(ui.todoSortMode, "urgency");
    applyViewPrefs({ todoSortMode: "importance" });
    assert.equal(ui.todoSortMode, "importance");
    applyViewPrefs({ intentCompact: "yes", todoSortMode: "bogus" });
    assert.equal(ui.todoSortMode, "importance");
  });

  it("loadViewPrefs and saveViewPrefs handle API success and failure gracefully", async () => {
    const fallback = await loadViewPrefs();
    assert.equal(typeof fallback.intentCompact, "boolean");

    setApiAvailableForTests(true);
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, opts = {}) => {
      if ((opts.method || "GET") === "PUT") {
        return { ok: true, status: 200, json: async () => ({ status: "ok" }) };
      }
      return { ok: true, status: 200, json: async () => ({ intentCompact: true, todoSortMode: "urgency" }) };
    };
    try {
      const loaded = await loadViewPrefs();
      assert.equal(loaded.intentCompact, true);
      assert.equal(loaded.todoSortMode, "urgency");
      saveViewPrefs();
    } finally {
      globalThis.fetch = origFetch;
    }

    // Error resilience
    const origFetch2 = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("boom");
    };
    try {
      const res = await loadViewPrefs();
      assert.equal(typeof res.todoSortMode, "string");
    } finally {
      globalThis.fetch = origFetch2;
    }
  });
});
