import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { CommandError, createCommandClient } from "../../cockpit-app/src/core/commandClient.js";
import { ContractError } from "../../cockpit-app/src/core/contracts.js";

/**
 * @param {any} body
 * @param {{ ok?: boolean, status?: number, jsonError?: boolean }} [opts]
 */
function makeResponse(body, { ok = true, status = 200, jsonError = false } = {}) {
  return {
    ok,
    status,
    json: async () => {
      if (jsonError) throw new SyntaxError("Unexpected token");
      return body;
    },
  };
}

describe("core/commandClient", () => {
  it("blocks all writes when bootState is BOOTING or OFFLINE_READONLY", async () => {
    let boot = /** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */ ("BOOTING");
    const statuses = [];
    const errors = [];
    let fetchCalled = false;

    const client = createCommandClient({
      fetchImpl: async () => {
        fetchCalled = true;
        return makeResponse({});
      },
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      onSyncStatusChange: (s) => statuses.push(s),
      onCommandError: (e) => errors.push(e),
    });

    await assert.rejects(
      () => client.createItem("todos", { text: "Blocked" }),
      (err) => err instanceof CommandError && err.code === "OFFLINE_READONLY"
    );
    boot = "OFFLINE_READONLY";
    await assert.rejects(
      () => client.patchSingleton("profile", { expectedUpdatedAt: "", name: "X" }),
      (err) => err instanceof CommandError && err.code === "OFFLINE_READONLY"
    );
    assert.equal(fetchCalled, false);
    assert.deepEqual(statuses, ["offline", "offline"]);
    assert.equal(errors.length, 2);
  });

  it("handles GET endpoints and validates responses via contracts.js", async () => {
    const client = createCommandClient({
      resolveUrl: (p) => `http://localhost/${p}`,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith("/api/env")) return makeResponse({ mode: "standalone", envLabel: "TEST" });
        if (u.endsWith("/api/collection/todos")) return makeResponse([{ id: "t1", text: "One" }]);
        if (u.endsWith("/api/notes")) return makeResponse([{ slug: "n1", title: "N1", updatedAt: "2026-01-01" }]);
        if (u.endsWith("/api/notes/n1")) {
          return makeResponse({ slug: "n1", title: "N1", content: "Body", updatedAt: "2026-01-01" });
        }
        return makeResponse({}, { ok: false, status: 404 });
      },
      getBootState: () => "READY",
    });

    const env = await client.getEnv();
    assert.equal(env.mode, "standalone");
    const todos = await client.getCollection("todos");
    assert.equal(todos.length, 1);
    const notes = await client.getNotesIndex();
    assert.equal(notes.length, 1);
    const note = await client.getNote("n1");
    assert.equal(note.content, "Body");
  });

  it("executes all mutation endpoints and emits saving -> saved sync statuses", async () => {
    const calls = [];
    const statuses = [];
    let boot = /** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */ ("READY");

    const client = createCommandClient({
      resolveUrl: (p) => `/${p}`,
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method, cache: init.cache, body: init.body });
        return makeResponse({ ok: true }, { status: init.method === "POST" ? 201 : 200 });
      },
    });

    client.setHooks({
      onSyncStatusChange: (s) => statuses.push(s),
      onCommandError: () => {},
    });

    await client.createItem("todos", { text: "Task 1" });
    await client.patchItem("todos", "t1", { expectedUpdatedAt: "", done: true });
    await client.deleteItem("todos", "t1");
    await client.patchSingleton("profile", { expectedUpdatedAt: "", name: "Don" });
    await client.createNote({ slug: "s1", title: "S1", content: "Hi" });
    await client.createNote({ content: "No slug" });
    client.setHooks({});
    await client.patchNote("s1", { expectedUpdatedAt: "", content: "Updated" });
    await client.deleteNote("s1");

    assert.equal(calls.length, 8);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].cache, "no-store");
    assert.equal(calls[1].method, "PATCH");
    assert.equal(calls[2].method, "DELETE");
    assert.equal(calls[3].url, "/api/collection/profile");
    assert.equal(calls[4].url, "/api/notes");
    assert.equal(calls[5].url, "/api/notes");
    assert.equal(calls[6].url, "/api/notes/s1");
    assert.equal(calls[7].method, "DELETE");
    assert.deepEqual(
      statuses,
      Array(8)
        .fill(null)
        .flatMap(() => ["saving", "saved"])
    );
  });

  it("rejects invalid routeKinds, empty ids/slugs, and unsupported singletons", async () => {
    const client = createCommandClient({
      fetchImpl: async () => makeResponse({}),
      getBootState: () => "READY",
    });

    await assert.rejects(() => client.createItem(/** @type {any} */ ("bad"), { text: "x" }), ContractError);
    await assert.rejects(() => client.patchItem("todos", "", { expectedUpdatedAt: "", done: true }), ContractError);
    await assert.rejects(() => client.deleteItem("todos", "  "), ContractError);
    await assert.rejects(
      () => client.patchSingleton(/** @type {any} */ ("todos"), { expectedUpdatedAt: "", name: "x" }),
      ContractError
    );
    await assert.rejects(() => client.patchNote("", { expectedUpdatedAt: "", title: "x" }), ContractError);
    await assert.rejects(() => client.deleteNote(""), ContractError);
  });

  it("serializes rapid mutations on the same resourceKey without racing", async () => {
    /** @type {string[]} */
    const order = [];
    const client = createCommandClient({
      getBootState: () => "READY",
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body || "{}"));
        order.push(`start:${parsed.text}`);
        if (parsed.text === "first") {
          await new Promise((r) => setTimeout(r, 25));
        }
        order.push(`end:${parsed.text}`);
        return makeResponse({ ok: true });
      },
    });

    const p1 = client.patchItem("todos", "same-id", { expectedUpdatedAt: "t0", text: "first" });
    const p2 = client.patchItem("todos", "same-id", { expectedUpdatedAt: "t1", text: "second" });
    await Promise.all([p1, p2]);

    assert.deepEqual(order, ["start:first", "end:first", "start:second", "end:second"]);
  });

  it("handles 409 Conflict, 500 errors, and malformed JSON without entering OFFLINE_READONLY", async () => {
    let boot = /** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */ ("READY");
    const errors = [];
    let mode = "conflict";

    const client = createCommandClient({
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      onCommandError: (e) => errors.push(e),
      fetchImpl: async () => {
        if (mode === "conflict") {
          return makeResponse(
            { error: "Stale record", code: "CONFLICT", currentUpdatedAt: "2026-02-01T00:00:00Z" },
            { ok: false, status: 409 }
          );
        }
        if (mode === "bare-500") {
          return makeResponse("not an object", { ok: false, status: 500 });
        }
        return makeResponse(null, { ok: true, status: 200, jsonError: true });
      },
    });

    await assert.rejects(
      () => client.patchItem("todos", "1", { expectedUpdatedAt: "old", done: true }),
      (err) =>
        err instanceof CommandError &&
        err.status === 409 &&
        err.code === "CONFLICT" &&
        err.currentUpdatedAt === "2026-02-01T00:00:00Z"
    );
    assert.equal(boot, "READY");

    mode = "bare-500";
    await assert.rejects(
      () => client.patchItem("todos", "1", { expectedUpdatedAt: "old", done: true }),
      (err) => err instanceof CommandError && err.status === 500 && err.code === "HTTP_500"
    );

    mode = "bad-json";
    await assert.rejects(
      () => client.patchItem("todos", "1", { expectedUpdatedAt: "old", done: true }),
      (err) => err instanceof CommandError && err.code === "BAD_RESPONSE"
    );
    assert.equal(errors.length, 3);
    assert.equal(boot, "READY");

    // GET 500 during BOOTING transitions to OFFLINE_READONLY
    boot = "BOOTING";
    mode = "bare-500";
    await assert.rejects(() => client.getCollection("todos"), CommandError);
    assert.equal(boot, "OFFLINE_READONLY");
  });

  it("transitions to OFFLINE_READONLY on network failure, timeout, or missing fetch", async () => {
    let boot = /** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */ ("READY");
    const statuses = [];

    const failingClient = createCommandClient({
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      onSyncStatusChange: (s) => statuses.push(s),
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    await assert.rejects(
      () => failingClient.patchItem("todos", "1", { expectedUpdatedAt: "", done: true }),
      (err) => err instanceof CommandError && err.code === "NETWORK_ERROR"
    );
    assert.equal(boot, "OFFLINE_READONLY");
    assert.deepEqual(statuses, ["saving", "offline"]);

    // Timeout test with AbortController
    boot = "READY";
    const timeoutClient = createCommandClient({
      timeoutMs: 15,
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason || new Error("Aborted")));
        }),
    });

    await assert.rejects(
      () => timeoutClient.getEnv(),
      (err) => err instanceof CommandError && err.code === "NETWORK_ERROR"
    );
    assert.equal(boot, "OFFLINE_READONLY");

    // Non-Error throw & missing fetch
    boot = "READY";
    const stringThrowClient = createCommandClient({
      timeoutMs: 0,
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      fetchImpl: async () => {
        throw "raw string failure";
      },
    });
    await assert.rejects(() => stringThrowClient.getEnv(), CommandError);

    const noFetchClient = createCommandClient({
      fetchImpl: /** @type {any} */ ("not-a-function"),
      getBootState: () => "READY",
      setBootState: (s) => {
        boot = s;
      },
    });
    await assert.rejects(
      () => noFetchClient.getEnv(),
      (err) => err instanceof CommandError && err.code === "NETWORK_ERROR"
    );

    // Without global AbortController
    const origAbort = globalThis.AbortController;
    // @ts-ignore
    globalThis.AbortController = undefined;
    try {
      const noAbortClient = createCommandClient({
        getBootState: () => "READY",
        fetchImpl: async () => makeResponse({ mode: "standalone" }),
      });
      const res = await noAbortClient.getEnv();
      assert.equal(res.mode, "standalone");
    } finally {
      globalThis.AbortController = origAbort;
    }
  });

  it("handles concurrent mutations when one finishes while another is still in flight", async () => {
    const statuses = [];
    let releaseFirst;
    const firstGate = new Promise((r) => {
      releaseFirst = r;
    });

    const client = createCommandClient({
      getBootState: () => "READY",
      onSyncStatusChange: (s) => statuses.push(s),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.text === "slow") {
          await firstGate;
        }
        return makeResponse({ ok: true });
      },
    });

    const pSlow = client.patchItem("todos", "1", { expectedUpdatedAt: "", text: "slow" });
    const pFast = client.patchItem("todos", "2", { expectedUpdatedAt: "", text: "fast" });
    await pFast;
    // While pSlow is still in flight, "saved" should NOT have fired yet
    assert.equal(statuses.includes("saved"), false);
    releaseFirst();
    await pSlow;
    assert.equal(statuses[statuses.length - 1], "saved");
  });

  it("promoteIdea validates payload/response, surfaces 409 CONFLICT & ALREADY_PROMOTED metadata, and enforces offline lock", async () => {
    let boot = /** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */ ("READY");
    const calls = [];
    let mode = "ok";

    const validResponse = {
      intent: { id: "int-1", title: "Role preview" },
      idea: {
        id: "idea-1",
        title: "Role preview",
        status: "Promoted",
        promotedIntentId: "int-1",
        promotedAt: "2026-12-11T12:00:00.000Z",
      },
      updatedProblems: [{ id: "prob-1", title: "P1", status: "Addressed", linkedIntentIds: ["int-1"] }],
      missingProblemIds: [],
    };

    const client = createCommandClient({
      resolveUrl: (p) => `/${p}`,
      getBootState: () => boot,
      setBootState: (s) => {
        boot = s;
      },
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method, body: init.body });
        if (mode === "conflict") {
          return makeResponse(
            {
              error: "Stale write on problem/prob-1",
              code: "CONFLICT",
              entity: "problem",
              id: "prob-1",
              currentUpdatedAt: "2026-12-10T15:30:00.000Z",
            },
            { ok: false, status: 409 }
          );
        }
        if (mode === "already-promoted") {
          return makeResponse(
            {
              error: "Idea is already promoted",
              code: "ALREADY_PROMOTED",
              entity: "idea",
              id: "idea-1",
              promotedIntentId: "int-existing",
              currentUpdatedAt: "2026-12-10T15:30:00.000Z",
            },
            { ok: false, status: 409 }
          );
        }
        return makeResponse(validResponse, { status: 201 });
      },
    });

    const payload = {
      ideaId: "idea-1",
      expectedIdeaUpdatedAt: "2026-12-04T09:00:00.000Z",
      expectedProblemUpdatedAt: { "prob-1": "2026-12-03T15:05:00.000Z" },
      intent: { title: "Role preview" },
    };

    const res = await client.promoteIdea(payload);
    assert.deepEqual(res, validResponse);
    assert.equal(calls[0].url, "/api/commands/promote-idea");
    assert.equal(calls[0].method, "POST");

    mode = "conflict";
    await assert.rejects(
      () => client.promoteIdea(payload),
      (err) =>
        err instanceof CommandError &&
        err.status === 409 &&
        err.code === "CONFLICT" &&
        err.entity === "problem" &&
        err.entityId === "prob-1" &&
        err.promotedIntentId === "" &&
        err.currentUpdatedAt === "2026-12-10T15:30:00.000Z"
    );

    mode = "already-promoted";
    await assert.rejects(
      () => client.promoteIdea(payload),
      (err) =>
        err instanceof CommandError &&
        err.status === 409 &&
        err.code === "ALREADY_PROMOTED" &&
        err.entity === "idea" &&
        err.entityId === "idea-1" &&
        err.promotedIntentId === "int-existing"
    );

    await assert.rejects(() => client.promoteIdea(/** @type {any} */ ({ ideaId: "" })), ContractError);

    boot = "OFFLINE_READONLY";
    await assert.rejects(
      () => client.promoteIdea(payload),
      (err) => err instanceof CommandError && err.code === "OFFLINE_READONLY"
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = /** @type {any} */ (async () => makeResponse({ mode: "standalone" }));
    try {
      const defaultFetchClient = createCommandClient({ getBootState: () => "READY" });
      const env = await defaultFetchClient.getEnv();
      assert.equal(env.mode, "standalone");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
