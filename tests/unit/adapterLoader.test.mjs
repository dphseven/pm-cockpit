import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import {
  initCockpitCore,
  getAdapterStatus,
  resetAdapterLoaderForTests,
  loadJiraAdapter,
} from "../../cockpit-app/src/core/adapterLoader.js";
import { ENV } from "../../cockpit-app/src/core/env.js";

describe("core/adapterLoader", () => {
  beforeEach(() => {
    resetAdapterLoaderForTests();
    ENV.assetBasePath = "";
  });

  it("initCockpitCore sets CockpitCore on globalThis and window", () => {
    const core = initCockpitCore();
    assert.equal(core.ENV, ENV);
    assert.equal(globalThis.CockpitCore, core);
    assert.equal(globalThis.window.CockpitCore, core);
  });

  it("falls back to default adapter when custom adapter fails to load, and caches promise", async () => {
    const mod1 = await loadJiraAdapter();
    const mod2 = await loadJiraAdapter();
    assert.equal(typeof mod1.normalizeJiraPayload, "function");
    assert.equal(mod1, mod2);
    const status = getAdapterStatus();
    assert.equal(status.state, "fallback");
  });

  it("handles degraded custom adapter (missing methods) and full custom adapter", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-adapter-test-"));
    const adaptersDir = path.join(tmpDir, "adapters");
    const integrationsDir = path.join(tmpDir, "src", "integrations");
    fs.mkdirSync(adaptersDir, { recursive: true });
    fs.mkdirSync(integrationsDir, { recursive: true });

    const defaultSrc = path.resolve(
      import.meta.dirname,
      "../../cockpit-app/src/integrations/jiraAdapter.default.js"
    );
    fs.copyFileSync(defaultSrc, path.join(integrationsDir, "jiraAdapter.default.js"));

    // 1. Degraded adapter (exports only one method)
    fs.writeFileSync(
      path.join(adaptersDir, "jiraAdapter.js"),
      `export function getIssueBrowseUrl(key) { return "https://custom/" + key; }\n`
    );
    ENV.assetBasePath = new URL(`file:///${tmpDir.replace(/\\/g, "/")}/`).href;

    const degradedMod = await loadJiraAdapter();
    assert.equal(degradedMod.getIssueBrowseUrl("ABC-1"), "https://custom/ABC-1");
    assert.equal(typeof degradedMod.normalizeJiraPayload, "function");
    const degStatus = getAdapterStatus();
    assert.equal(degStatus.state, "degraded");
    assert.equal(degStatus.missingMethods.length > 0, true);

    // 2. Complete custom adapter (use a fresh temp dir to bypass ESM URL cache)
    const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-adapter-ok-"));
    fs.mkdirSync(path.join(tmpDir2, "adapters"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir2, "src", "integrations"), { recursive: true });
    fs.copyFileSync(defaultSrc, path.join(tmpDir2, "src", "integrations", "jiraAdapter.default.js"));
    fs.writeFileSync(
      path.join(tmpDir2, "adapters", "jiraAdapter.js"),
      `export * from "../src/integrations/jiraAdapter.default.js";\n`
    );
    resetAdapterLoaderForTests();
    ENV.assetBasePath = new URL(`file:///${tmpDir2.replace(/\\/g, "/")}/`).href;
    const okMod = await loadJiraAdapter();
    assert.equal(typeof okMod.normalizeJiraPayload, "function");
    assert.equal(getAdapterStatus().state, "ok");

    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  });

  it("falls back cleanly when custom adapter throws a non-Error value", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-adapter-throw-"));
    fs.mkdirSync(path.join(tmpDir, "adapters"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "src", "integrations"), { recursive: true });
    const defaultSrc = path.resolve(
      import.meta.dirname,
      "../../cockpit-app/src/integrations/jiraAdapter.default.js"
    );
    fs.copyFileSync(defaultSrc, path.join(tmpDir, "src", "integrations", "jiraAdapter.default.js"));
    fs.writeFileSync(path.join(tmpDir, "adapters", "jiraAdapter.js"), `throw "raw-string-error";\n`);

    ENV.assetBasePath = new URL(`file:///${tmpDir.replace(/\\/g, "/")}/`).href;
    const mod = await loadJiraAdapter();
    assert.equal(typeof mod.normalizeJiraPayload, "function");
    assert.equal(getAdapterStatus().error, "raw-string-error");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
