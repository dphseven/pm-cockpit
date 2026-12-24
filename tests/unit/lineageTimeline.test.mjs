import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  formatLineageDate,
  renderLineageTimelineHtml,
  handleLineageTimelineClick,
} from "../../cockpit-app/src/ui/lineageTimeline.js";

describe("ui/lineageTimeline", () => {
  describe("formatLineageDate", () => {
    it("returns 'No date' when timestampMs is null or timestampStr is empty", () => {
      assert.equal(formatLineageDate("2026-03-10", null), "No date");
      assert.equal(formatLineageDate("", Date.UTC(2026, 2, 10)), "No date");
      assert.equal(formatLineageDate(null, undefined), "No date");
    });

    it("formats valid UTC timestamps cleanly", () => {
      const ms = Date.UTC(2026, 0, 15, 12, 0, 0);
      assert.equal(formatLineageDate("2026-01-15T12:00:00Z", ms), "Jan 15, 2026");
    });

    it("falls back to truncated timestamp string when timestampMs is invalid", () => {
      assert.equal(formatLineageDate("2026-04-02T00:00:00Z", Number.NaN), "2026-04-02");
      assert.equal(formatLineageDate("2026-04-03T00:00:00Z", 1e20), "2026-04-03");
      assert.equal(formatLineageDate("   ", Number.NaN), "   ");
    });
  });

  describe("renderLineageTimelineHtml", () => {
    it("renders empty state when there are no upstream nodes", () => {
      const htmlEmpty = renderLineageTimelineHtml({ targetType: "intent", targetId: "int-1", nodes: [] });
      assert.match(htmlEmpty, /Upstream Lineage/);
      assert.match(htmlEmpty, /<span class="tag">0<\/span>/);
      assert.match(htmlEmpty, /No upstream evidence linked yet\./);

      const htmlOnlyCurrent = renderLineageTimelineHtml({
        targetType: "intent",
        targetId: "int-1",
        nodes: [
          {
            type: "intent",
            id: "int-1",
            title: "Solo Intent",
            missing: false,
            timestamp: "2026-04-01",
            timestampMs: Date.UTC(2026, 3, 1),
            status: "on-track",
            isCurrent: true,
          },
        ],
      });
      assert.match(htmlOnlyCurrent, /<span class="tag">0<\/span>/);
      assert.match(htmlOnlyCurrent, /No upstream evidence linked yet\./);
      assert.doesNotMatch(htmlOnlyCurrent, /Solo Intent/);
    });

    it("supports hideHeader option", () => {
      const html = renderLineageTimelineHtml(
        { targetType: "idea", targetId: "idea-1", nodes: [] },
        { hideHeader: true }
      );
      assert.doesNotMatch(html, /class="lineage-header"/);
      assert.match(html, /No upstream evidence linked yet\./);
    });

    it("renders chronological nodes with badges, persona tags, missing records, and current node", () => {
      const html = renderLineageTimelineHtml({
        targetType: "intent",
        targetId: "int-1",
        nodes: [
          {
            type: "discovery",
            id: "disc-1",
            title: "Checkout friction interview",
            missing: false,
            timestamp: "2026-01-10",
            timestampMs: Date.UTC(2026, 0, 10),
            status: "",
            persona: "Buyer",
            relation: "supports",
            note: "Customers abandoned cart at step 3.",
            isCurrent: false,
          },
          {
            type: "discovery",
            id: "disc-2",
            title: "Power user feedback",
            missing: false,
            timestamp: "",
            timestampMs: null,
            status: "",
            persona: "Admin",
            relation: "contradicts",
            note: "Prefers multi-step review.",
            isCurrent: false,
          },
          {
            type: "problem",
            id: "prob-1",
            title: "Slow checkout completion",
            missing: false,
            timestamp: "2026-01-20",
            timestampMs: Date.UTC(2026, 0, 20),
            status: "Validated",
            subType: "Opportunity",
            isCurrent: false,
          },
          {
            type: "idea",
            id: "idea-1",
            title: "Express Checkout",
            missing: false,
            timestamp: "2026-01-25",
            timestampMs: Date.UTC(2026, 0, 25),
            status: "Promoted",
            isCurrent: false,
          },
          {
            type: "idea",
            id: "idea-missing",
            title: "Missing Solution (idea-missing)",
            missing: true,
            timestamp: "",
            timestampMs: null,
            status: "",
            relation: "supports",
            note: "Stale link note should not display.",
            isCurrent: false,
          },
          {
            type: "intent",
            id: "int-1",
            title: "One-Click Checkout",
            missing: false,
            timestamp: "2026-02-01",
            timestampMs: Date.UTC(2026, 1, 1),
            status: "on-track",
            isCurrent: true,
          },
        ],
      });

      assert.match(html, /<span class="tag">5<\/span>/);
      assert.match(html, /class="lineage-type-badge is-discovery">Discovery<\/span>/);
      assert.match(html, /class="lineage-type-badge is-problem">Opportunity<\/span>/);
      assert.match(html, /class="lineage-type-badge is-idea">Solution<\/span>/);
      assert.match(html, /class="lineage-type-badge is-intent">Intent<\/span>/);
      assert.match(html, /Jan 10, 2026/);
      assert.match(html, /No date/);
      assert.match(html, /@Buyer/);
      assert.match(html, /lineage-rel-badge is-supports">▲ Supports<\/span>/);
      assert.match(html, /lineage-rel-badge is-contradicts">▼ Contradicts<\/span>/);
      assert.match(html, /Customers abandoned cart at step 3\./);

      // Clickable upstream nodes
      assert.match(
        html,
        /class="lineage-node-link" data-lineage-open-type="discovery" data-lineage-open-id="disc-1">Checkout friction interview ↗<\/button>/
      );
      assert.match(
        html,
        /class="lineage-node-link" data-lineage-open-type="problem" data-lineage-open-id="prob-1">Slow checkout completion ↗<\/button>/
      );

      // Missing node renders as a compact red pill without a card box or stale note
      assert.match(html, /class="lineage-node is-missing"/);
      assert.match(html, /class="lineage-missing-inline"/);
      assert.match(
        html,
        /<span class="lineage-missing-pill" title="idea-missing">⚠ Missing solution record<\/span>/
      );
      assert.doesNotMatch(html, /data-lineage-open-id="idea-missing"/);
      assert.doesNotMatch(html, /Stale link note should not display\./);

      // Current node is non-clickable and shows Current pill
      assert.match(html, /class="lineage-node is-current"/);
      assert.match(html, /<span class="lineage-current-pill">Current<\/span>/);
      assert.doesNotMatch(html, /data-lineage-open-id="int-1"/);
      assert.match(html, /<span class="lineage-node-title">One-Click Checkout<\/span>/);
    });

    it("escapes HTML/XSS in dynamic fields", () => {
      const html = renderLineageTimelineHtml({
        targetType: "intent",
        targetId: "int-xss",
        nodes: [
          {
            type: "discovery",
            id: 'd-"1<script>',
            title: '<img src=x onerror="alert(1)">',
            missing: false,
            timestamp: "2026-01-01",
            timestampMs: Date.UTC(2026, 0, 1),
            status: "<b>New</b>",
            persona: "<svg/onload=alert(1)>",
            relation: "supports",
            note: "<script>evil()</script>",
            isCurrent: false,
          },
        ],
      });

      assert.doesNotMatch(html, /<script>/i);
      assert.doesNotMatch(html, /<img /i);
      assert.doesNotMatch(html, /<svg/i);
      assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
      assert.match(html, /&lt;script&gt;evil\(\)&lt;\/script&gt;/);
      assert.match(html, /@&lt;svg\/onload=alert\(1\)&gt;/);
    });

    it("handles sparse/missing node fields and non-array nodes gracefully", () => {
      assert.match(renderLineageTimelineHtml(null), /No upstream evidence linked yet\./);
      const html = renderLineageTimelineHtml({
        nodes: [
          { missing: true },
          { missing: true, id: "m-1" },
          { missing: true, type: "problem", id: "p-1", title: "Missing Prob" },
          { isCurrent: false },
          { isCurrent: true, id: "curr-1" },
        ],
      });
      assert.match(html, /⚠ Missing linked record/);
      assert.match(html, /⚠ Missing problem record/);
      assert.match(html, /Untitled/);
    });
  });

  describe("handleLineageTimelineClick", () => {
    function makeClickEvent(type, id) {
      const btn = {
        dataset: { lineageOpenType: type, lineageOpenId: id },
      };
      return {
        target: {
          closest(selector) {
            return selector === "[data-lineage-open-type][data-lineage-open-id]" ? btn : null;
          },
        },
      };
    }

    it("routes clicks to all 4 plane handlers", () => {
      const calls = [];
      const handlers = {
        openDiscoveryById: (id) => calls.push(["discovery", id]),
        openProblemById: (id) => calls.push(["problem", id]),
        openIdeaById: (id) => calls.push(["idea", id]),
        openIntentById: (id) => calls.push(["intent", id]),
      };

      assert.equal(handleLineageTimelineClick(makeClickEvent("discovery", "disc-1"), handlers), true);
      assert.equal(handleLineageTimelineClick(makeClickEvent("problem", "prob-2"), handlers), true);
      assert.equal(handleLineageTimelineClick(makeClickEvent("idea", "idea-3"), handlers), true);
      assert.equal(handleLineageTimelineClick(makeClickEvent("intent", "int-4"), handlers), true);

      assert.deepEqual(calls, [
        ["discovery", "disc-1"],
        ["problem", "prob-2"],
        ["idea", "idea-3"],
        ["intent", "int-4"],
      ]);
    });

    it("returns false for non-matching targets or unknown types and supports getAttribute fallback", () => {
      const nonMatching = { target: { closest: () => null } };
      assert.equal(handleLineageTimelineClick(nonMatching, {}), false);
      assert.equal(handleLineageTimelineClick(null, {}), false);
      assert.equal(handleLineageTimelineClick(makeClickEvent("unknown", "x-1"), {}), false);
      assert.equal(handleLineageTimelineClick(makeClickEvent("discovery", ""), {}), false);

      const viaAttr = {
        target: {
          closest: () => ({
            getAttribute: (name) => (name === "data-lineage-open-type" ? "idea" : "idea-attr-1"),
          }),
        },
      };
      let opened = "";
      assert.equal(handleLineageTimelineClick(viaAttr, { openIdeaById: (id) => { opened = id; } }), true);
      assert.equal(opened, "idea-attr-1");

      const emptyAttr = {
        target: {
          closest: () => ({}),
        },
      };
      assert.equal(handleLineageTimelineClick(emptyAttr, {}), false);
    });
  });
});
