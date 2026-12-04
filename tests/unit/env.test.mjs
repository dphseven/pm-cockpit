import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ENV,
  resolveAssetUrl,
  readDomainStorage,
  writeDomainStorage,
} from "../../app/src/core/env.js";

describe("core/env", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
    ENV.assetBasePath = "";
    ENV.storage = null;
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

  it("readDomainStorage / writeDomainStorage round-trips localStorage", async () => {
    await writeDomainStorage("todos", { todos: [{ id: "1" }] }, "pm_cockpit_todos_v1");
    const loaded = readDomainStorage("todos", "pm_cockpit_todos_v1");
    assert.deepEqual(loaded, { todos: [{ id: "1" }] });
  });

  it("readDomainStorage / writeDomainStorage delegates to ENV.storage hooks", async () => {
    const saved = [];
    ENV.storage = {
      skipLocalStorage: true,
      loadState: (domain) => (domain === "notes" ? { notes: ["from-hook"] } : null),
      saveState: async (domain, data, key) => saved.push({ domain, data, key }),
    };

    assert.deepEqual(readDomainStorage("notes", "k1"), { notes: ["from-hook"] });
    await writeDomainStorage("notes", { notes: ["updated"] }, "k1");
    assert.equal(globalThis.localStorage.getItem("k1"), null);
    assert.deepEqual(saved, [{ domain: "notes", data: { notes: ["updated"] }, key: "k1" }]);
  });
});
