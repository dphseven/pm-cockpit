import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  getLocalDateStr,
  getRollingQuarters,
  groupItemsByProduct,
  isSafeUrl,
  downloadJson,
  formatSpan,
  formatStatus,
  formatSdlcStage,
  groupItemsByStage,
  escapeHtml,
  normalizeEpicsList,
  copyTextWithFeedback,
} from "../../cockpit-app/src/core/utils.js";

describe("core/utils", () => {
  it("getLocalDateStr formats YYYY-MM-DD and offsets days", () => {
    const today = getLocalDateStr(0);
    const tomorrow = getLocalDateStr(1);
    assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(tomorrow, /^\d{4}-\d{2}-\d{2}$/);
    assert.notEqual(today, tomorrow);
  });

  it("getRollingQuarters returns 4 distinct quarters 1..4", () => {
    const qs = getRollingQuarters();
    assert.equal(qs.length, 4);
    assert.deepEqual([...qs].sort(), [1, 2, 3, 4]);
  });

  it("groupItemsByProduct sorts alphabetically and places ungrouped last", () => {
    const items = [
      { id: 1, product: "" },
      { id: 2, product: "Zulu" },
      { id: 3, product: "alpha" },
      { id: 4, product: "Alpha" },
    ];
    const groups = groupItemsByProduct(items, (x) => x.product);
    assert.deepEqual(
      groups.map((g) => g.key),
      ["alpha", "zulu", "__ungrouped__"]
    );
    const groups2 = groupItemsByProduct([{ id: 1, product: "Beta" }, { id: 2, product: "" }], (x) => x.product);
    assert.deepEqual(groups2.map((g) => g.key), ["beta", "__ungrouped__"]);
    assert.equal(groups[0].items.length, 2);
    assert.equal(groups[2].label, "Other / Ungrouped");
    const nullGroups = groupItemsByProduct([{ id: 1 }], () => null);
    assert.equal(nullGroups[0].key, "__ungrouped__");
  });

  it("isSafeUrl allows http/https and rejects javascript/data/relative", () => {
    assert.equal(isSafeUrl("https://example.com/path"), true);
    assert.equal(isSafeUrl("HTTP://example.com"), true);
    assert.equal(isSafeUrl("javascript:alert(1)"), false);
    assert.equal(isSafeUrl("data:text/html,<script>"), false);
    assert.equal(isSafeUrl("/relative/path"), false);
  });

  it("formatSpan handles range, single bound, horizon fallback, and empty", () => {
    assert.equal(formatSpan({ start: "PI 26.8", end: "PI 26.9" }), "PI 26.8 → PI 26.9");
    assert.equal(formatSpan({ start: "PI 26.8", end: "PI 26.8" }), "PI 26.8");
    assert.equal(formatSpan({ start: "Q1 2027" }), "Q1 2027");
    assert.equal(formatSpan({ end: "Q2 2027" }), "Q2 2027");
    assert.equal(formatSpan({ horizon: "now" }), "NOW");
    assert.equal(formatSpan({}), "");
  });

  it("formatStatus maps known keys and falls back to raw string", () => {
    assert.equal(formatStatus("on-track"), "On Track");
    assert.equal(formatStatus("at-risk"), "At Risk");
    assert.equal(formatStatus("custom-state"), "custom-state");
  });

  it("escapeHtml escapes &, <, >, quotes", () => {
    assert.equal(
      escapeHtml(`<div class="x" data-a='1'>&</div>`),
      "&lt;div class=&quot;x&quot; data-a=&#39;1&#39;&gt;&amp;&lt;/div&gt;"
    );
  });

  it("normalizeEpicsList deduplicates uppercased keys and normalizes span fields", () => {
    assert.deepEqual(normalizeEpicsList(null), []);
    const out = normalizeEpicsList([
      "proj-1",
      { key: "PROJ-1", summary: "Dup" },
      { key: " proj-2 ", summary: " Main ", pi: "PI 26.8" },
      { key: "PROJ-3", start: "PI 26.8", end: "PI 26.9" },
      { key: "" },
    ]);
    assert.deepEqual(out, [
      { key: "PROJ-1", summary: "", start: "", end: "" },
      { key: "PROJ-2", summary: "Main", start: "PI 26.8", end: "PI 26.8" },
      { key: "PROJ-3", summary: "", start: "PI 26.8", end: "PI 26.9" },
    ]);
  });

  it("downloadJson creates object URL, clicks anchor, and revokes URL", () => {
    const origCreate = globalThis.document.createElement;
    const origCreateUrl = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let clicked = false;
    let revoked = "";
    const anchor = { href: "", download: "", click: () => { clicked = true; } };
    globalThis.document.createElement = () => anchor;
    URL.createObjectURL = () => "blob:mock";
    URL.revokeObjectURL = (u) => { revoked = u; };
    try {
      downloadJson("out.json", { a: 1 });
      assert.equal(anchor.href, "blob:mock");
      assert.equal(anchor.download, "out.json");
      assert.equal(clicked, true);
      assert.equal(revoked, "blob:mock");
    } finally {
      globalThis.document.createElement = origCreate;
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("formatSdlcStage and groupItemsByStage map known stages and group unstaged last", () => {
    assert.equal(formatSdlcStage("dev-test"), "Dev/Test");
    assert.equal(formatSdlcStage("custom"), "custom");
    assert.equal(formatSdlcStage(""), "");

    const groups = groupItemsByStage([
      { id: 1, sdlcStage: "launch" },
      { id: 2, sdlcStage: "backlog" },
      { id: 3, sdlcStage: "backlog" },
      { id: 4, sdlcStage: "unknown" },
    ]);
    assert.deepEqual(
      groups.map((g) => g.key),
      ["backlog", "launch", "__unstaged__"]
    );
    assert.equal(groups[0].items.length, 2);
    assert.equal(groups[2].label, "Unstaged");
  });

  it("copyTextWithFeedback uses clipboard API, execCommand fallback, and handles errors", async () => {
    const origNav = globalThis.navigator;
    const btn = { textContent: "Copy" };
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: async () => {} } },
    });
    try {
      await copyTextWithFeedback("hello", btn);
      assert.equal(btn.textContent, "Copied ✓");
      await new Promise((r) => setTimeout(r, 10));

      // Fallback path without navigator.clipboard
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
      const origCreate = globalThis.document.createElement;
      const origBody = globalThis.document.body;
      const origExec = globalThis.document.execCommand;
      const ta = { value: "", style: {}, select: () => {}, remove: () => {} };
      globalThis.document.createElement = () => ta;
      globalThis.document.body = { appendChild: () => {} };
      globalThis.document.execCommand = () => true;
      try {
        await copyTextWithFeedback("fallback", null);
        assert.equal(ta.value, "fallback");
      } finally {
        globalThis.document.createElement = origCreate;
        globalThis.document.body = origBody;
        globalThis.document.execCommand = origExec;
      }

      // Error catch path
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { clipboard: { writeText: async () => { throw new Error("denied"); } } },
      });
      await copyTextWithFeedback("fail", btn);
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNav });
    }
  });
});
