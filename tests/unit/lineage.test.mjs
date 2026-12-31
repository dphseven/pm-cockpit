import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseTimestampMs,
  buildLineageIndex,
  getProvenanceChain,
  getEvidenceGroups,
  searchLinkableProblems,
} from "../../cockpit-app/src/core/lineage.js";

describe("core/lineage", () => {
  it("parseTimestampMs handles YYYY-MM-DD, ISO, invalid, and non-string values", () => {
    assert.equal(parseTimestampMs("2026-12-01"), Date.parse("2026-12-01T00:00:00.000Z"));
    assert.equal(parseTimestampMs("2026-12-01T12:30:00.000Z"), Date.parse("2026-12-01T12:30:00.000Z"));
    assert.equal(parseTimestampMs("  "), null);
    assert.equal(parseTimestampMs("not-a-date"), null);
    assert.equal(parseTimestampMs(null), null);
    assert.equal(parseTimestampMs(123), null);
  });

  it("buildLineageIndex tolerates empty/default inputs and invalid items", () => {
    const empty = buildLineageIndex();
    assert.equal(empty.objectivesById.size, 0);
    assert.equal(empty.problemsById.size, 0);
    assert.equal(empty.discoveryById.size, 0);
    assert.equal(buildLineageIndex(/** @type {any} */ (null)).problemsById.size, 0);

    const weird = buildLineageIndex(/** @type {any} */ ({
      objectives: [null, { id: "" }, { id: "obj-1", linkedProblemIds: ["p-1", 42, "p-1"], linkedIntentIds: "bad" }],
      problems: [{ id: "p-1", title: "P1", linkedDiscovery: [null, { discoveryId: "" }, { discoveryId: "d-1", relation: "other", note: 123 }] }],
      discoveryEntries: [{ id: "d-1", title: "D1", linkedProblems: ["p-1"] }],
      ideas: [{ id: "i-1", title: "I1", problemIds: ["p-1", "missing-p"], promotedIntentId: "int-1" }],
      intents: [{ id: "int-1", title: "Int1", sourceIdeaId: "i-missing", problemIds: ["p-1"] }],
    }));
    assert.equal(weird.objectiveIdsByProblemId.get("p-1")?.length, 1);
    assert.equal(weird.discoveryById.size, 1);
    assert.equal(weird.directDiscoveryByProblemId.get("p-1")?.[0]?.relation, "");
    assert.equal(weird.directDiscoveryByProblemId.get("p-1")?.[0]?.note, "");
  });

  it("getProvenanceChain handles invalid inputs and missing records", () => {
    const index = buildLineageIndex({});
    assert.deepEqual(getProvenanceChain("", "", index).nodes, []);
    assert.deepEqual(getProvenanceChain("bad", "x", index).nodes, []);
    assert.deepEqual(getProvenanceChain("problem", "  ", index).nodes, []);
    assert.deepEqual(getProvenanceChain("problem", null, index).nodes, []);
    assert.deepEqual(getProvenanceChain("problem", "p-1", /** @type {any} */ (null)).nodes, []);

    const missingObj = getProvenanceChain("objective", "obj-x", index);
    assert.equal(missingObj.nodes[0].missing, true);
    assert.equal(missingObj.nodes[0].title, "Missing Objective (obj-x)");

    const missingProb = getProvenanceChain("problem", "p-x", index);
    assert.equal(missingProb.nodes[0].missing, true);
    assert.equal(missingProb.nodes[0].title, "Missing Problem (p-x)");

    const missingIdea = getProvenanceChain("idea", "i-x", index);
    assert.equal(missingIdea.nodes[0].missing, true);
    assert.equal(missingIdea.nodes[0].title, "Missing Solution (i-x)");

    const missingIntent = getProvenanceChain("intent", "int-x", index);
    assert.equal(missingIntent.nodes[0].missing, true);
    assert.equal(missingIntent.nodes[0].title, "Missing Intent (int-x)");
  });

  it("getProvenanceChain builds top-down spine for objective, problem, idea, and intent", () => {
    const index = buildLineageIndex({
      objectives: [
        { id: "obj-1", title: "Help visitors pick a card", linkedProblemIds: ["p-1", "p-2"], linkedIntentIds: ["int-1"] },
        { id: "obj-2", title: "Second obj", linkedProblemIds: ["p-1"], linkedIntentIds: ["int-1"] },
        { id: "obj-3", title: "Via problem only", linkedProblemIds: ["p-2"] },
      ],
      problems: [
        { id: "p-1", title: "Hard to compare cards", type: "Problem", linkedIntentIds: ["int-1"] },
        { id: "p-2", title: "Quiz demand", type: "Opportunity" },
        { id: "p-orphan", title: "No objective", type: "Problem", linkedIntentIds: ["int-1"] },
      ],
      ideas: [
        { id: "i-1", title: "Card quiz", problemIds: ["p-1", "p-2"], promotedIntentId: "int-1" },
      ],
      intents: [
        { id: "int-1", title: "Launch quiz", sourceIdeaId: "i-1", problemIds: ["p-1"] },
      ],
    });

    const objChain = getProvenanceChain("objective", "obj-1", index);
    assert.deepEqual(objChain.nodes.map((n) => n.id), ["obj-1"]);

    const probChain = getProvenanceChain("problem", "p-1", index);
    assert.deepEqual(probChain.nodes.map((n) => n.id), ["obj-1", "obj-2", "p-1"]);
    assert.equal(probChain.nodes[2].isCurrent, true);

    const ideaChain = getProvenanceChain("idea", "i-1", index);
    assert.deepEqual(ideaChain.nodes.map((n) => n.id), ["obj-1", "obj-2", "obj-3", "p-1", "p-2", "i-1"]);

    const intentChain = getProvenanceChain("intent", "int-1", index);
    assert.deepEqual(intentChain.nodes.map((n) => n.id), ["obj-1", "obj-2", "obj-3", "p-1", "p-orphan", "p-2", "i-1", "int-1"]);
  });

  it("getEvidenceGroups groups risk-first, deduplicates, merges notes/relations, sorts newest-first, and attaches via", () => {
    const index = buildLineageIndex({
      objectives: [
        { id: "obj-1", title: "Obj 1", linkedProblemIds: ["p-1", "p-2"] },
      ],
      problems: [
        {
          id: "p-1",
          title: "Problem 1",
          type: "Problem",
          linkedDiscovery: [
            { discoveryId: "d-sup-old", relation: "supports", note: "old support" },
            { discoveryId: "d-sup-new", relation: "supports", note: "new support" },
            { discoveryId: "d-both", relation: "supports", note: "from p1" },
            { discoveryId: "d-missing", relation: "contradicts", note: "gone" },
          ],
        },
        {
          id: "p-2",
          title: "Opp 2",
          type: "Opportunity",
          linkedDiscovery: [
            { discoveryId: "d-both", relation: "contradicts", note: "from p2" },
            { discoveryId: "d-ctx", relation: "", note: "neutral note" },
          ],
        },
        { id: "p-empty", title: "No links" },
      ],
      discovery: [
        { id: "d-sup-old", title: "Old", date: "2026-12-01", type: "Interview", persona: "Admin" },
        { id: "d-sup-new", title: "New", date: "2026-12-12", type: "Survey", persona: "User" },
        { id: "d-both", title: "Both", date: "2026-12-10" },
        { id: "d-ctx", title: "Context", date: "" },
        { id: "d-backlink", title: "Backlink", date: "2026-12-05", linkedProblems: ["p-1"] },
      ],
      ideas: [
        { id: "i-1", title: "Idea 1", problemIds: ["p-1", "p-2"], promotedIntentId: "int-1" },
      ],
      intents: [
        { id: "int-1", title: "Intent 1", sourceIdeaId: "i-1" },
      ],
    });

    assert.equal(getEvidenceGroups("bad", "x", index).counts.total, 0);
    assert.equal(getEvidenceGroups("problem", "missing", index).counts.total, 0);
    assert.equal(getEvidenceGroups("idea", "missing", index).counts.total, 0);
    assert.equal(getEvidenceGroups("problem", "p-empty", index).counts.total, 0);

    // Direct problem view has empty `via`
    const p1Ev = getEvidenceGroups("problem", "p-1", index);
    assert.equal(p1Ev.supports[0].id, "d-sup-new");
    assert.equal(p1Ev.supports[0].via.length, 0);

    // Objective view inherits across p-1 and p-2, contradicts overrides supports, notes merge
    const objEv = getEvidenceGroups("objective", "obj-1", index);
    assert.equal(objEv.counts.contradicts, 2);
    assert.equal(objEv.counts.supports, 2);
    assert.equal(objEv.counts.context, 2);
    assert.equal(objEv.counts.total, 6);
    const mergedBoth = objEv.contradicts.find((e) => e.id === "d-both");
    assert.equal(mergedBoth?.note, "from p1 · from p2");
    assert.equal(mergedBoth?.via.length, 2);
    const missing = objEv.contradicts.find((e) => e.id === "d-missing");
    assert.equal(missing?.missing, true);
    assert.equal(objEv.context[0].id, "d-backlink");

    // Idea and Intent inherit via their problems
    assert.equal(getEvidenceGroups("idea", "i-1", index).counts.total, 6);
    assert.equal(getEvidenceGroups("intent", "int-1", index).counts.total, 6);

    // Cover tie-breakers, missing timestamps, empty objective, and default fallbacks
    const tieIndex = buildLineageIndex({
      objectives: [
        { id: "obj-empty", title: "" },
        { id: "obj-tie", title: "Tie", linkedProblemIds: ["p-tie", "p-nodisc", "p-missing"] },
      ],
      problems: [
        {
          id: "p-tie",
          title: "",
          linkedDiscovery: [
            { discoveryId: "d-c", relation: "supports", note: "" },
            { discoveryId: "d-a", relation: "supports", note: "" },
            { discoveryId: "d-b", relation: "supports", note: "" },
            { discoveryId: "d-b", relation: "supports", note: "second" },
            { discoveryId: "d-d", relation: "supports", note: "" },
          ],
        },
        { id: "p-nodisc", title: "No disc" },
      ],
      discovery: [
        { id: "d-a", title: "", date: "2026-12-01" },
        { id: "d-b", title: "B", createdAt: "2026-12-01" },
        { id: "d-c", title: "C" },
        { id: "d-d", title: "D" },
      ],
      ideas: [{ id: "i-empty", title: "" }],
      intents: [{ id: "int-empty", title: "" }],
    });
    assert.equal(getEvidenceGroups("objective", "obj-empty", tieIndex).counts.total, 0);
    assert.equal(getEvidenceGroups("intent", "int-empty", tieIndex).counts.total, 0);
    const tieEv = getEvidenceGroups("objective", "obj-tie", tieIndex);
    assert.deepEqual(tieEv.supports.map((e) => e.id), ["d-a", "d-b", "d-c", "d-d"]);
    assert.equal(tieEv.supports[1].note, "second");
    assert.equal(getEvidenceGroups("problem", /** @type {any} */ (null), tieIndex).counts.total, 0);
    assert.equal(getProvenanceChain("idea", "i-empty", tieIndex).nodes.length, 1);
    assert.equal(getProvenanceChain("intent", "int-empty", tieIndex).nodes.length, 1);
    assert.equal(getProvenanceChain("problem", "p-nodisc", tieIndex).nodes.length, 2);
    assert.equal(getProvenanceChain("objective", "obj-empty", tieIndex).nodes.length, 1);
  });

  it("searchLinkableProblems excludes linked IDs and filters by query", () => {
    const problems = [
      { id: "p-1", title: "Onboarding friction", type: "Problem", status: "Validated", tags: ["ux"] },
      { id: "p-2", title: "Scheduled exports", type: "Opportunity", status: "New", tags: ["reports"] },
      { id: "p-3", title: "Slow search", type: "Problem", status: "New" },
    ];
    assert.deepEqual(searchLinkableProblems(problems, "", ["p-1"]).map((p) => p.id), ["p-2", "p-3"]);
    assert.deepEqual(searchLinkableProblems(problems, "reports", []).map((p) => p.id), ["p-2"]);
    assert.deepEqual(searchLinkableProblems(problems, /** @type {any} */ (null), /** @type {any} */ (null)).length, 3);
    assert.deepEqual(searchLinkableProblems(/** @type {any} */ (null)), []);
  });
});
