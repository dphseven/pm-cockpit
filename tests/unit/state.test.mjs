import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ui,
  getBootState,
  setBootState,
  applyViewPrefs,
  registerPrefsHooks,
  loadViewPrefs,
  saveViewPrefs,
} from "../../cockpit-app/src/core/state.js";

describe("core/state", () => {
  beforeEach(() => {
    setBootState("BOOTING");
    registerPrefsHooks({});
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
      discovery: { weeklyTarget: 4, quarterlyTarget: 40 },
    });
    assert.equal(ui.intentCompact, true);
    assert.equal(ui.todoSortMode, "urgency");
    assert.equal(ui.discoveryWeeklyTarget, 4);
    assert.equal(ui.discoveryQuarterlyTarget, 40);
    applyViewPrefs({ todoSortMode: "importance", discovery: { weeklyTarget: 0, quarterlyTarget: -5 } });
    assert.equal(ui.todoSortMode, "importance");
    assert.equal(ui.discoveryWeeklyTarget, 4);
    assert.equal(ui.discoveryQuarterlyTarget, 40);
    applyViewPrefs({ intentCompact: "yes", todoSortMode: "bogus", discovery: "bad" });
    assert.equal(ui.todoSortMode, "importance");
    assert.equal(ui.discoveryWeeklyTarget, 4);
  });

  it("loadViewPrefs and saveViewPrefs delegate to registered prefs hooks", async () => {
    const fallback = await loadViewPrefs();
    assert.equal(typeof fallback.intentCompact, "boolean");
    assert.deepEqual(fallback.discovery, { weeklyTarget: 2, quarterlyTarget: 25 });
    assert.equal(await saveViewPrefs(), null); // no-op when unregistered

    /** @type {any[]} */
    const savedPayloads = [];
    registerPrefsHooks({
      load: async () => ({
        intentCompact: true,
        todoSortMode: "urgency",
        discovery: { weeklyTarget: 3, quarterlyTarget: 30 },
        updatedAt: "t1",
      }),
      save: async (payload) => {
        savedPayloads.push(payload);
        return { ...payload, updatedAt: "t2" };
      },
    });
    const loaded = await loadViewPrefs();
    assert.equal(loaded.intentCompact, true);
    assert.equal(loaded.todoSortMode, "urgency");
    assert.deepEqual(loaded.discovery, { weeklyTarget: 3, quarterlyTarget: 30 });

    await saveViewPrefs();
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].expectedUpdatedAt, "t1");
    assert.deepEqual(savedPayloads[0].discovery, { weeklyTarget: 3, quarterlyTarget: 30 });

    await saveViewPrefs();
    assert.equal(savedPayloads[1].expectedUpdatedAt, "t2");
  });
});
