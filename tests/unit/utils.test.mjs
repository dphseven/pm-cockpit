import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  getLocalDateStr,
  getRollingQuarters,
  groupItemsByProduct,
  isSafeUrl,
  formatSpan,
  formatStatus,
  escapeHtml,
  normalizeEpicsList,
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
    assert.equal(groups[0].items.length, 2);
    assert.equal(groups[2].label, "Other / Ungrouped");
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
    const out = normalizeEpicsList([
      "proj-1",
      { key: "PROJ-1", summary: "Dup" },
      { key: " proj-2 ", summary: " Main ", pi: "PI 26.8" },
      { key: "" },
    ]);
    assert.deepEqual(out, [
      { key: "PROJ-1", summary: "", start: "", end: "" },
      { key: "PROJ-2", summary: "Main", start: "PI 26.8", end: "PI 26.8" },
    ]);
  });
});
