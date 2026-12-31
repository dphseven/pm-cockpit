import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatLineageDate,
  renderProvenanceEvidenceHtml,
  handleLineageTimelineClick,
} from "../../cockpit-app/src/ui/lineageTimeline.js";

describe("ui/lineageTimeline", () => {
  it("formatLineageDate handles valid, missing, and invalid timestamps", () => {
    assert.equal(formatLineageDate("2026-12-01", Date.parse("2026-12-01T00:00:00.000Z")), "Dec 1, 2026");
    assert.equal(formatLineageDate("", null), "No date");
    assert.equal(formatLineageDate("2026-12-01", "not-a-number"), "2026-12-01");
    assert.equal(formatLineageDate("2026-12-01", NaN), "2026-12-01");
    assert.equal(formatLineageDate("99999-01-01", 1e20), "99999-01-0");
  });

  it("renderProvenanceEvidenceHtml renders Provenance chain, optional View in Tree, and risk-first Evidence groups", () => {
    const html = renderProvenanceEvidenceHtml(
      {
        targetType: "idea",
        targetId: "idea-1",
        nodes: [
          { type: "objective", id: "obj-1", title: "Obj <1>", subType: "", status: "", missing: false, isCurrent: false },
          { type: "problem", id: "p-missing", title: "Missing", subType: "Opportunity", status: "", missing: true, isCurrent: false },
          { type: "idea", id: "idea-1", title: "Quiz", subType: "", status: "", missing: false, isCurrent: true },
        ],
      },
      {
        contradicts: [
          {
            id: "d-1",
            title: "Survey <contra>",
            subType: "Survey",
            persona: "Shopper",
            timestamp: "2026-12-10",
            timestampMs: Date.parse("2026-12-10T00:00:00.000Z"),
            relation: "contradicts",
            note: "Search by name",
            missing: false,
            via: [{ type: "problem", id: "p-1", title: "Find card", subType: "Opportunity" }],
          },
        ],
        supports: [
          {
            id: "d-2",
            title: "Usability",
            subType: "",
            persona: "",
            timestamp: "",
            timestampMs: null,
            relation: "supports",
            note: "",
            missing: false,
            via: [],
          },
        ],
        context: [
          {
            id: "d-miss",
            title: "Missing Discovery",
            subType: "",
            persona: "",
            timestamp: "",
            timestampMs: null,
            relation: "",
            note: "",
            missing: true,
            via: [],
          },
        ],
        counts: { contradicts: 1, supports: 1, context: 1, total: 3 },
      },
      { showViewInTree: true }
    );

    assert.ok(html.includes("Provenance"));
    assert.ok(html.includes("View in Tree ↗"));
    assert.ok(html.includes("Obj &lt;1&gt;"));
    assert.ok(html.includes("⚠ Missing opportunity record"));
    assert.ok(html.includes("· Current"));
    assert.ok(html.includes("1 contradicts · 1 supports · 1 context"));
    assert.ok(html.includes("▼ Contradicts (1)"));
    assert.ok(html.includes("▲ Supports (1)"));
    assert.ok(html.includes("• Context (1)"));
    assert.ok(html.includes("via Opportunity"));
    assert.ok(html.includes("⚠ Missing discovery record"));
    assert.ok(html.indexOf("Contradicts (1)") < html.indexOf("Supports (1)"));
  });

  it("renderProvenanceEvidenceHtml handles empty state and minimal/missing fields", () => {
    const html = renderProvenanceEvidenceHtml(
      { targetType: "problem", targetId: "p-1", nodes: [] },
      { contradicts: [], supports: [], context: [], counts: { contradicts: 0, supports: 0, context: 0, total: 0 } }
    );
    assert.ok(html.includes("No provenance available."));
    assert.ok(html.includes("No upstream evidence linked yet."));
    assert.ok(!html.includes("View in Tree"));

    const minimal = renderProvenanceEvidenceHtml(null, null, { showViewInTree: true, treeTargetType: "objective", treeTargetId: "o-1" });
    assert.ok(minimal.includes("View in Tree ↗"));
    assert.ok(!renderProvenanceEvidenceHtml({}, null, { showViewInTree: true }).includes("View in Tree ↗"));

    const withProblemVia = renderProvenanceEvidenceHtml(
      { targetType: "idea", targetId: "i-1", nodes: [{ type: "", id: "", title: "", subType: "", missing: true, isCurrent: false }, { type: "idea", id: "i-miss", title: "Missing", subType: "", missing: true, isCurrent: true }] },
      {
        contradicts: [],
        supports: [
          { id: "", title: "", subType: 123, persona: 123, timestamp: "", timestampMs: null, relation: "supports", note: 123, missing: false, via: [{ type: "problem", id: "p-1", title: "", subType: "Problem" }] },
          { id: "d-novia", title: "No via", subType: "", persona: "", timestamp: "", timestampMs: null, relation: "supports", note: "", missing: false, via: null },
        ],
        context: [{ id: "", title: "", subType: "", persona: "", timestamp: "", timestampMs: null, relation: "", note: "", missing: true, via: [] }],
        counts: { contradicts: 0, supports: 2, context: 1, total: 3 },
      },
      { showViewInTree: true }
    );
    assert.ok(withProblemVia.includes("via Problem"));
    assert.ok(withProblemVia.includes("⚠ Missing linked record"));
    assert.ok(withProblemVia.includes("View in Tree ↗"));
  });

  it("handleLineageTimelineClick routes objective, discovery, problem, idea, intent, and View in Tree clicks", () => {
    const calls = [];
    const handlers = {
      openObjectiveById: (id) => calls.push(["objective", id]),
      openDiscoveryById: (id) => calls.push(["discovery", id]),
      openProblemById: (id) => calls.push(["problem", id]),
      openIdeaById: (id) => calls.push(["idea", id]),
      openIntentById: (id) => calls.push(["intent", id]),
      openInTree: (type, id) => calls.push(["tree", type, id]),
    };

    const mkEvent = (selectorMap) => ({
      target: {
        closest: (sel) => selectorMap[sel] || null,
      },
    });

    assert.equal(handleLineageTimelineClick(mkEvent({}), handlers), false);
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-tree-type][data-lineage-tree-id]": { dataset: { lineageTreeType: "idea", lineageTreeId: "i-1" } } }),
        handlers
      ),
      true
    );
    for (const type of ["objective", "discovery", "problem", "idea", "intent"]) {
      assert.equal(
        handleLineageTimelineClick(
          mkEvent({ "[data-lineage-open-type][data-lineage-open-id]": { dataset: { lineageOpenType: type, lineageOpenId: `${type}-1` } } }),
          handlers
        ),
        true
      );
    }
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-open-type][data-lineage-open-id]": { dataset: { lineageOpenType: "unknown", lineageOpenId: "u-1" } } }),
        handlers
      ),
      false
    );
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-open-type][data-lineage-open-id]": { getAttribute: (k) => (k === "data-lineage-open-type" ? "problem" : "") } }),
        handlers
      ),
      false
    );
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-open-type][data-lineage-open-id]": { getAttribute: () => null } }),
        handlers
      ),
      false
    );
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-tree-type][data-lineage-tree-id]": { getAttribute: (k) => (k === "data-lineage-tree-type" ? "problem" : "p-1") } }),
        {}
      ),
      false
    );
    assert.equal(
      handleLineageTimelineClick(
        mkEvent({ "[data-lineage-tree-type][data-lineage-tree-id]": { getAttribute: () => null } }),
        {}
      ),
      false
    );
    assert.equal(handleLineageTimelineClick(null), false);
    assert.deepEqual(calls, [
      ["tree", "idea", "i-1"],
      ["objective", "objective-1"],
      ["discovery", "discovery-1"],
      ["problem", "problem-1"],
      ["idea", "idea-1"],
      ["intent", "intent-1"],
    ]);
  });
});
