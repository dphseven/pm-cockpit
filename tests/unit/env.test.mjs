import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  ENV,
  resolveAssetUrl,
  fetchCollection,
  saveCollection,
  fetchNotesIndex,
  fetchNote,
  saveNote,
  deleteNote,
  applyEnvironmentUi,
  setApiAvailableForTests,
  loadEnvFromServer,
  isApiAvailable,
  getLastReadError,
  clearLastReadError,
} from "../../cockpit-app/src/core/env.js";

describe("core/env", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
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

  it("loadEnvFromServer handles success, HTTP error, network throw, and file: protocol", async () => {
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

    // file: protocol
    const origLoc = globalThis.window.location;
    globalThis.window.location = { protocol: "file:" };
    try {
      const env = await loadEnvFromServer();
      assert.equal(isApiAvailable(), false);
      assert.equal(env.mode, "offline");
    } finally {
      globalThis.window.location = origLoc;
    }

    // preloadedEnv without capabilities + empty server capabilities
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

    // No window global at module load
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

  it("fetchCollection / saveCollection handle offline, 200, 404, 500, and throws", async () => {
    assert.equal(await saveCollection("todos", [{ id: "1" }]), false);
    assert.equal(await fetchCollection("todos"), null);

    setApiAvailableForTests(true);
    const origFetch = globalThis.fetch;
    let status = 200;
    let shouldThrow = false;
    globalThis.fetch = async (_url, opts = {}) => {
      if (shouldThrow) throw new Error("network");
      if ((opts.method || "GET") === "PUT") {
        return { ok: status === 200, status, json: async () => ({ status: "ok" }) };
      }
      return { ok: status === 200, status, json: async () => [{ id: "from-api" }] };
    };
    try {
      assert.deepEqual(await fetchCollection("ideas"), [{ id: "from-api" }]);
      assert.equal(await saveCollection("ideas", [{ id: "saved" }]), true);

      status = 404;
      assert.equal(await fetchCollection("ideas"), null);

      status = 500;
      clearLastReadError();
      assert.equal(await fetchCollection("ideas"), null);
      assert.match(getLastReadError(), /500/);
      assert.equal(await saveCollection("ideas", []), false);

      shouldThrow = true;
      assert.equal(await fetchCollection("ideas"), null);
      assert.equal(await saveCollection("ideas", []), false);
    } finally {
      globalThis.fetch = origFetch;
    }

    // No window global at module load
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

  it("notes helpers handle offline, 200, non-200, and network throws", async () => {
    assert.equal(await fetchNotesIndex(), null);
    assert.equal(await fetchNote("s"), null);
    assert.equal(await saveNote("s", {}), null);
    assert.equal(await deleteNote("s"), false);

    setApiAvailableForTests(true);
    const origFetch = globalThis.fetch;
    let mode = "ok";
    globalThis.fetch = async (url, opts = {}) => {
      if (mode === "throw") throw new Error("net");
      if (mode === "fail") return { ok: false, status: 500, json: async () => ({}) };
      if (String(url).endsWith("/api/notes")) {
        return { ok: true, status: 200, json: async () => (mode === "non-array" ? {} : [{ slug: "a" }]) };
      }
      if (opts.method === "DELETE") return { ok: true, status: 200 };
      return { ok: true, status: 200, json: async () => ({ slug: "a", content: "hi" }) };
    };
    try {
      assert.deepEqual(await fetchNotesIndex(), [{ slug: "a" }]);
      assert.deepEqual(await fetchNote("a"), { slug: "a", content: "hi" });
      assert.deepEqual(await saveNote("a", { content: "hi" }), { slug: "a", content: "hi" });
      assert.equal(await deleteNote("a"), true);

      mode = "non-array";
      assert.equal(await fetchNotesIndex(), null);

      mode = "fail";
      assert.equal(await fetchNotesIndex(), null);
      assert.equal(await fetchNote("a"), null);
      assert.equal(await saveNote("a", {}), null);
      assert.equal(await deleteNote("a"), false);

      mode = "throw";
      assert.equal(await fetchNotesIndex(), null);
      assert.equal(await fetchNote("a"), null);
      assert.equal(await saveNote("a", {}), null);
      assert.equal(await deleteNote("a"), false);
    } finally {
      globalThis.fetch = origFetch;
    }

    // No window global at module load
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

      // Safe no-op when document is undefined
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
