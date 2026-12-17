import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STAGE_ORDER,
  makeNodeKey,
  parseNodeKey,
  buildSolutioningGraph,
  computeLineageSubgraph,
  filterSolutioningGraph,
  computeFunnelMetrics,
  buildOstForest,
  computeInitialCanvasLayout,
} from "../../cockpit-app/src/core/solutioningGraph.js";

function sampleCollections() {
  return {
    discoveryEntries: [
      {
        id: "d1",
        title: "Admin Onboarding Interview",
        summary: "Admins struggle with role setup",
        type: "Interview",
        persona: "PM",
        date: "2026-12-01",
        tags: ["onboarding", "roles"],
        linkedProblems: ["p1", "p-missing"],
      },
      {
        id: "d2",
        title: "Support Ticket Spike",
        rawNotes: "Many permission confusion tickets",
        tags: ["support"],
        createdAt: "2026-12-02",
        linkedProblems: ["p1"],
      },
      {
        id: "d3",
        title: "Unmapped Telemetry Signal",
        summary: "Dropoff on step 3",
        type: "Telemetry",
        persona: "Engineer",
        date: "2026-12-03",
        tags: [],
        linkedProblems: [],
      },
      null,
      { title: "Missing ID" },
    ],
    problems: [
      {
        id: "p1",
        title: "Unclear Role Permissions",
        summary: "Admins cannot preview permissions",
        type: "Problem",
        status: "Validated",
        linkedDiscovery: [
          { discoveryId: "d1", relation: "supports", note: "Confirmed in walkthrough" },
          { discoveryId: "d2", relation: "contradicts", note: "Partial counter-signal" },
          { discoveryId: "d-missing", relation: "supports", note: "" },
          { relation: "supports" },
          null,
        ],
        linkedIntentIds: ["int1", "int2"],
        tags: ["permissions"],
        createdAt: "2026-12-01",
      },
      {
        id: "p2",
        title: "Slow CSV Export",
        summary: "",
        status: "New",
        linkedDiscovery: [],
        linkedIntentIds: [],
        tags: [],
      },
      null,
      { id: "" },
    ],
    ideas: [
      {
        id: "i1",
        title: "Role Preview Matrix",
        description: "Show capability table before invite",
        status: "Promoted",
        problemIds: ["p1", 42, "  "],
        promotedIntentId: "int1",
        tags: ["ux"],
        createdAt: "2026-12-02",
      },
      {
        id: "i2",
        title: "Role Wizard",
        description: "Guided role flow",
        status: "Exploring",
        problemIds: ["p1"],
        promotedIntentId: "",
        tags: [],
      },
      {
        id: "i3",
        title: "Standalone Shortcut Idea",
        description: "Orphan bet",
        status: "New",
        problemIds: [],
        promotedIntentId: "",
      },
      null,
      { id: "" },
    ],
    intents: [
      {
        id: "int1",
        title: "Streamlined Role Setup",
        why: "Reduce onboarding friction",
        product: "Core",
        status: "on-track",
        start: "PI 26.8",
        sourceIdeaId: "i1",
        problemIds: ["p1"],
        createdAt: "2026-12-03",
      },
      {
        id: "int2",
        title: "Direct Problem Intent",
        scope: "Quick fix without idea",
        status: "not-started",
        sourceIdeaId: "",
        problemIds: ["p1"],
      },
      {
        id: "int3",
        title: "Unbacked Legacy Intent",
        why: "",
        scope: "",
        status: "at-risk",
        sourceIdeaId: "i-missing",
        problemIds: [],
      },
      null,
      { id: "" },
    ],
  };
}

describe("core/solutioningGraph", () => {
  it("exports STAGE_ORDER and node key helpers", () => {
    assert.deepEqual(STAGE_ORDER, ["discovery", "problem", "idea", "intent"]);
    assert.equal(makeNodeKey("idea", "i1"), "idea:i1");
    assert.deepEqual(parseNodeKey("discovery:d1"), { type: "discovery", id: "d1" });
    assert.equal(parseNodeKey(/** @type {any} */ (null)), null);
    assert.equal(parseNodeKey("invalid"), null);
    assert.equal(parseNodeKey(":id"), null);
    assert.equal(parseNodeKey("unknown:1"), null);
    assert.equal(parseNodeKey("idea:"), null);
  });

  it("builds a complete graph, merges duplicate edges, and marks orphans", () => {
    const empty = buildSolutioningGraph();
    assert.equal(empty.nodeList.length, 0);
    assert.equal(empty.edges.length, 0);

    const nullCols = buildSolutioningGraph(/** @type {any} */ (null));
    assert.equal(nullCols.nodeList.length, 0);

    const graph = buildSolutioningGraph(sampleCollections());
    assert.equal(graph.byStage.discovery.length, 3);
    assert.equal(graph.byStage.problem.length, 2);
    assert.equal(graph.byStage.idea.length, 3);
    assert.equal(graph.byStage.intent.length, 3);

    const d1ToP1 = graph.edgeByKey.get("discovery-problem:discovery:d1->problem:p1");
    assert.equal(d1ToP1?.relation, "supports");
    assert.equal(d1ToP1?.note, "Confirmed in walkthrough");

    const d2ToP1 = graph.edgeByKey.get("discovery-problem:discovery:d2->problem:p1");
    assert.equal(d2ToP1?.relation, "contradicts");

    const p1ToInt1 = graph.edgeByKey.get("problem-intent:problem:p1->intent:int1");
    assert.equal(p1ToInt1?.viaIdea, true);

    const p1ToInt2 = graph.edgeByKey.get("problem-intent:problem:p1->intent:int2");
    assert.equal(p1ToInt2?.viaIdea, false);

    assert.equal(graph.nodes.get("discovery:d3")?.isOrphan, true);
    assert.equal(graph.nodes.get("problem:p1")?.isOrphan, false);

    // Also cover note enrichment and viaIdea enrichment when discovery/intent merge order flips
    const extraGraph = buildSolutioningGraph({
      discoveryEntries: [{ id: "d1", title: "D1", linkedProblems: ["p1"] }],
      problems: [
        {
          id: "p1",
          title: "P1",
          linkedDiscovery: [
            { discoveryId: "d1", relation: "supports", note: "" },
            { discoveryId: "d1", relation: "supports", note: "Enriched note" },
            { discoveryId: "d1", relation: "supports", note: "Second note" },
          ],
          linkedIntentIds: ["int1"],
        },
        { id: "p2", title: "P2", linkedIntentIds: ["int2"] },
      ],
      ideas: [{ id: "i1", title: "I1", problemIds: ["p1"], promotedIntentId: "int1" }],
      intents: [
        { id: "int1", title: "Int1", sourceIdeaId: "i1", problemIds: ["p1"] },
        { id: "int2", title: "Int2" },
      ],
    });
    assert.equal(extraGraph.edgeByKey.get("discovery-problem:discovery:d1->problem:p1")?.note, "Enriched note");
    assert.equal(extraGraph.edgeByKey.get("problem-intent:problem:p1->intent:int1")?.viaIdea, true);
    assert.equal(computeFunnelMetrics(extraGraph).rates.problemToIdea, 50);

    // Cover duplicate problemIds/node keys and sourceIdeaId without promotedIntentId on idea
    const dupGraph = buildSolutioningGraph({
      discoveryEntries: [
        { id: "d1", title: "" },
        { id: "d1", title: "Duplicate ignored" },
      ],
      problems: [{ id: "p1", title: "P1", linkedIntentIds: ["int1"] }],
      ideas: [{ id: "i1", title: "I1", problemIds: ["p1"] }],
      intents: [{ id: "int1", title: "Int1", sourceIdeaId: "i1" }],
    });
    assert.equal(dupGraph.byStage.discovery.length, 1);
    assert.equal(dupGraph.nodes.get("discovery:d1")?.title, "d1");
    assert.equal(dupGraph.edgeByKey.get("problem-intent:problem:p1->intent:int1")?.viaIdea, true);
  });

  it("computes upstream and downstream BFS lineage subgraphs including diamond paths", () => {
    const graph = buildSolutioningGraph(sampleCollections());

    const emptySub = computeLineageSubgraph(graph, null);
    assert.equal(emptySub.selectedKey, null);
    assert.equal(emptySub.connectedNodeKeys.size, 0);

    const missingSub = computeLineageSubgraph(graph, "idea:nope");
    assert.equal(missingSub.selectedKey, null);

    const fromP1 = computeLineageSubgraph(graph, "problem:p1");
    assert.equal(fromP1.selectedKey, "problem:p1");
    assert.deepEqual([...fromP1.upstreamKeys].sort(), ["discovery:d1", "discovery:d2"]);
    assert.equal(fromP1.downstreamKeys.has("idea:i1"), true);
    assert.equal(fromP1.downstreamKeys.has("idea:i2"), true);
    assert.equal(fromP1.downstreamKeys.has("intent:int1"), true);
    assert.equal(fromP1.downstreamKeys.has("intent:int2"), true);

    // Diamond graph to exercise already-visited branches in both BFS directions
    const diamond = buildSolutioningGraph({
      discoveryEntries: [{ id: "d1", title: "D1" }],
      problems: [{ id: "p1", title: "P1", linkedDiscovery: [{ discoveryId: "d1" }] }],
      ideas: [{ id: "i1", title: "I1", problemIds: ["p1"], promotedIntentId: "int1" }],
      intents: [{ id: "int1", title: "Int1", sourceIdeaId: "i1", problemIds: ["p1"] }],
    });
    const upFromInt = computeLineageSubgraph(diamond, "intent:int1");
    assert.equal(upFromInt.upstreamKeys.has("discovery:d1"), true);
    const downFromProb = computeLineageSubgraph(diamond, "problem:p1");
    assert.equal(downFromProb.downstreamKeys.has("intent:int1"), true);
  });

  it("filters graph by query and mode (all, connected, gaps)", () => {
    const graph = buildSolutioningGraph(sampleCollections());

    const all = filterSolutioningGraph(graph);
    assert.equal(all.nodeList.length, graph.nodeList.length);

    const connected = filterSolutioningGraph(graph, "", "connected");
    assert.equal(connected.nodes.has("discovery:d3"), false);
    assert.equal(connected.nodes.has("problem:p2"), false);
    assert.equal(connected.nodes.has("idea:i3"), false);
    assert.equal(connected.nodes.has("intent:int3"), false);
    assert.equal(connected.nodes.has("intent:int1"), true);

    const gaps = filterSolutioningGraph(graph, "", "gaps");
    assert.equal(gaps.nodes.has("discovery:d3"), true);
    assert.equal(gaps.nodes.has("problem:p2"), true);
    assert.equal(gaps.nodes.has("idea:i2"), true);
    assert.equal(gaps.nodes.has("idea:i3"), true);
    assert.equal(gaps.nodes.has("intent:int3"), true);
    assert.equal(gaps.nodes.has("intent:int1"), false);

    // Problem with discovery but no downstream is a gap; problem with ideas but no discovery is also a gap
    const probGaps = buildSolutioningGraph({
      discoveryEntries: [{ id: "d1", title: "D1" }],
      problems: [
        { id: "p1", title: "P1" },
        { id: "p2", title: "P2", linkedDiscovery: [{ discoveryId: "d1" }] },
      ],
      ideas: [{ id: "i1", title: "I1", problemIds: ["p1"] }],
    });
    const probGapFiltered = filterSolutioningGraph(probGaps, "", "gaps");
    assert.equal(probGapFiltered.nodes.has("problem:p1"), true);
    assert.equal(probGapFiltered.nodes.has("problem:p2"), true);

    const searched = filterSolutioningGraph(graph, "telemetry", "all");
    assert.deepEqual(
      searched.nodeList.map((n) => n.key),
      ["discovery:d3"]
    );
  });

  it("computes funnel metrics, gaps, and traceability matrix rows", () => {
    const emptyMetrics = computeFunnelMetrics(buildSolutioningGraph());
    assert.equal(emptyMetrics.rates.discoveryToProblem, 0);
    assert.equal(emptyMetrics.rates.intentBackedByDiscovery, 0);
    assert.equal(emptyMetrics.matrixRows.length, 0);

    const graph = buildSolutioningGraph(sampleCollections());
    const metrics = computeFunnelMetrics(graph);
    assert.deepEqual(metrics.counts, { discovery: 3, problem: 2, idea: 3, intent: 3 });
    assert.equal(metrics.rates.discoveryToProblem, 67);
    assert.equal(metrics.rates.problemBackedByDiscovery, 50);
    assert.equal(metrics.rates.problemToIdea, 50);
    assert.equal(metrics.rates.ideaToIntent, 33);
    assert.equal(metrics.rates.intentBackedByDiscovery, 67);

    assert.deepEqual(
      metrics.gaps.unmappedDiscovery.map((n) => n.id),
      ["d3"]
    );
    assert.deepEqual(
      metrics.gaps.unaddressedProblems.map((n) => n.id),
      ["p2"]
    );
    assert.deepEqual(
      metrics.gaps.orphanIdeas.map((n) => n.id),
      ["i3"]
    );
    assert.deepEqual(
      metrics.gaps.unbackedIntents.map((n) => n.id),
      ["int3"]
    );

    const row1 = metrics.matrixRows.find((r) => r.intent.id === "int1");
    const row2 = metrics.matrixRows.find((r) => r.intent.id === "int2");
    const row3 = metrics.matrixRows.find((r) => r.intent.id === "int3");
    assert.equal(row1?.strength, "Strong");
    assert.equal(row1?.supportsCount, 1);
    assert.equal(row1?.contradictsCount, 1);
    assert.equal(row2?.strength, "Partial");
    assert.equal(row3?.strength, "Unbacked");

    // Partial strength when only an idea or only a problem is linked
    const partialGraph = buildSolutioningGraph({
      ideas: [{ id: "i1", title: "I1", promotedIntentId: "int1" }],
      intents: [
        { id: "int1", title: "Int1", sourceIdeaId: "i1" },
        { id: "int2", title: "Int2" },
      ],
    });
    const partialMetrics = computeFunnelMetrics(partialGraph);
    assert.equal(partialMetrics.matrixRows[0]?.strength, "Partial");
    assert.equal(partialMetrics.matrixRows[1]?.strength, "Unbacked");
  });

  it("builds OST forest and deterministic initial canvas layout", () => {
    const graph = buildSolutioningGraph(sampleCollections());
    const forest = buildOstForest(graph);
    assert.equal(forest.trees.length, 2);
    assert.equal(forest.trees[0]?.problem.id, "p1");
    assert.equal(forest.trees[0]?.discoveries.length, 2);
    assert.equal(forest.trees[0]?.ideaBranches.length, 2);
    assert.deepEqual(
      forest.trees[0]?.directIntents.map((n) => n.id),
      ["int2"]
    );
    assert.deepEqual(
      forest.unmappedDiscovery.map((n) => n.id),
      ["d3"]
    );
    assert.deepEqual(
      forest.orphanIdeas.map((n) => n.id),
      ["i3"]
    );
    assert.deepEqual(
      forest.unbackedIntents.map((n) => n.id),
      ["int3"]
    );

    const layout = computeInitialCanvasLayout(graph);
    assert.equal(layout.get("discovery:d1")?.x, 48);
    assert.equal(layout.get("problem:p1")?.x, 368);
    assert.equal(layout.get("idea:i1")?.x, 688);
    assert.equal(layout.get("intent:int1")?.x, 1008);
    assert.equal(layout.get("problem:p1")?.y, 64);
    assert.equal(layout.get("problem:p2")?.y, 188);
  });
});
