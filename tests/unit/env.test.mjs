import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ENV,
  resolveAssetUrl,
  applyEnvironmentUi,
  setApiAvailableForTests,
  loadEnvFromServer,
  isApiAvailable,
} from "../../cockpit-app/src/core/env.js";

describe("core/env", () => {
  beforeEach(() => {
    ENV.assetBasePath = "";
    ENV.mode = "standalone";
    ENV.envLabel = "";
    setApiAvailableForTests(false);
  });

  it("resolveAssetUrl uses assetBasePath when configured and falls back to module root", () => {
    ENV.assetBasePath = "https://cdn.example.com/cockpit/";
    assert.equal(
      resolveAssetUrl("/reference-data/pi-calendar.json"),
      "https://cdn.example.com/cockpit/reference-data/pi-calendar.json"
    );
    ENV.assetBasePath = "";
    const url = resolveAssetUrl("reference-data/pi-calendar.json");
    assert.match(url, /reference-data\/pi-calendar\.json$/);
    assert.equal(typeof resolveAssetUrl(""), "string");
  });

  it("loadEnvFromServer handles success, HTTP error, network throw, file: protocol, and preloadedEnv", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ mode: "work", envLabel: "WORK", capabilities: { jiraSync: false } }),
    });
    try {
      const env = await loadEnvFromServer();
      assert.equal(isApiAvailable(), true);
      assert.equal(env.mode, "work");
      assert.equal(env.capabilities.jiraSync, false);
    } finally {
      globalThis.fetch = origFetch;
    }

    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => null });
    try {
      await loadEnvFromServer();
      assert.equal(isApiAvailable(), true);
    } finally {
      globalThis.fetch = origFetch;
    }

    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    try {
      const env = await loadEnvFromServer();
      assert.equal(isApiAvailable(), false);
      assert.equal(env.mode, "offline");
    } finally {
      globalThis.fetch = origFetch;
    }

    globalThis.fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    try {
      const env = await loadEnvFromServer();
      assert.equal(isApiAvailable(), false);
      assert.equal(env.mode, "offline");
    } finally {
      globalThis.fetch = origFetch;
    }

    const origLoc = globalThis.window.location;
    globalThis.window.location = { protocol: "file:" };
    try {
      const env = await loadEnvFromServer();
      assert.equal(isApiAvailable(), false);
      assert.equal(env.mode, "offline");
    } finally {
      globalThis.window.location = origLoc;
    }

    globalThis.window.CockpitEnv = { mode: "work" };
    const preloadedMod = await import(`../../cockpit-app/src/core/env.js?preloaded=${Date.now()}`);
    assert.equal(preloadedMod.ENV.mode, "work");
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ mode: "standalone" }) });
    try {
      await preloadedMod.loadEnvFromServer();
      assert.equal(preloadedMod.ENV.capabilities.jiraSync, true);
    } finally {
      globalThis.fetch = origFetch;
    }

    const origWin = globalThis.window;
    // @ts-ignore
    globalThis.window = undefined;
    try {
      const noWinMod = await import(`../../cockpit-app/src/core/env.js?noWin=${Date.now()}`);
      assert.equal(noWinMod.ENV.mode, "standalone");
    } finally {
      globalThis.window = origWin;
    }
  });

  it("applyEnvironmentUi updates env badge and sidebar connection indicator", () => {
    const brandText = { children: /** @type {any[]} */ ([]), appendChild(el) { this.children.push(el); } };
    const btn = { classes: new Set(), title: "", classList: { add(c) { btn.classes.add(c); }, remove(c) { btn.classes.delete(c); } } };
    const statusText = { textContent: "" };

    const origQS = globalThis.document.querySelector;
    const origById = globalThis.document.getElementById;
    const origCreate = globalThis.document.createElement;
    let badgeCreated = null;

    globalThis.document.querySelector = (sel) => (sel === ".brand-text" ? brandText : null);
    globalThis.document.getElementById = (id) => {
      if (id === "cockpit-env-badge") return badgeCreated;
      if (id === "btn-connect-folder") return btn;
      if (id === "sidebar-folder-status") return statusText;
      return null;
    };
    globalThis.document.createElement = () => {
      badgeCreated = { id: "", className: "", textContent: "" };
      return badgeCreated;
    };

    try {
      ENV.envLabel = "WORK";
      setApiAvailableForTests(true);
      applyEnvironmentUi();
      assert.equal(badgeCreated?.textContent, "WORK");
      assert.equal(btn.classes.has("connected"), true);
      assert.equal(statusText.textContent, "Connected · WORK");

      ENV.envLabel = "";
      applyEnvironmentUi();
      assert.equal(statusText.textContent, "Connected · Local Server");

      setApiAvailableForTests(false);
      applyEnvironmentUi();
      assert.equal(btn.classes.has("connected"), false);
      assert.equal(statusText.textContent, "Offline · Read-Only");

      const origDoc = globalThis.document;
      // @ts-ignore
      globalThis.document = undefined;
      try {
        applyEnvironmentUi();
      } finally {
        globalThis.document = origDoc;
      }
    } finally {
      globalThis.document.querySelector = origQS;
      globalThis.document.getElementById = origById;
      globalThis.document.createElement = origCreate;
    }
  });
});
