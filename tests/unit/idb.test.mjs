import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { openHandleDb } from "../../cockpit-app/src/core/idb.js";

describe("core/idb", () => {
  it("rejects when indexedDB is unavailable", async () => {
    const orig = globalThis.window.indexedDB;
    globalThis.window.indexedDB = undefined;
    try {
      await assert.rejects(() => openHandleDb(), /IndexedDB unavailable/);
    } finally {
      globalThis.window.indexedDB = orig;
    }
  });

  it("opens DB, runs onupgradeneeded for missing/existing stores, and handles success & error", async () => {
    const orig = globalThis.window.indexedDB;
    const origGlobal = globalThis.indexedDB;
    try {
      const created = [];
      /** @type {any} */
      const req = {
        result: {
          objectStoreNames: { contains: (n) => n === "handles" },
          createObjectStore: (n) => created.push(n),
        },
        error: new Error("open-failed"),
      };
      const fakeIdb = {
        open: () => req,
      };
      globalThis.window.indexedDB = /** @type {any} */ (fakeIdb);
      globalThis.indexedDB = /** @type {any} */ (fakeIdb);

      const p1 = openHandleDb();
      req.onupgradeneeded();
      assert.deepEqual(created, ["media"]);
      // Also test when handles store is missing
      req.result.objectStoreNames = { contains: () => false };
      req.onupgradeneeded();
      assert.deepEqual(created, ["media", "handles", "media"]);
      req.onsuccess();
      const db = await p1;
      assert.equal(db, req.result);

      const p2 = openHandleDb();
      req.onerror();
      await assert.rejects(() => p2, /open-failed/);
    } finally {
      globalThis.window.indexedDB = orig;
      globalThis.indexedDB = origGlobal;
    }
  });
});
