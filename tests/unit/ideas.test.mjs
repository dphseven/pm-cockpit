import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { searchLinkableProblems, normalizeIdeaItem } from "../../cockpit-app/src/planes/ideas.js";

describe("planes/ideas", () => {
  it("searchLinkableProblems filters out linked IDs and matches by title, type, status, or tags", () => {
    const problems = [
      { id: "prob-1", title: "Build Latency", type: "Problem", status: "Validated", tags: ["ci"] },
      { id: "prob-2", title: "Onboarding Friction", type: "Opportunity", status: "New", tags: ["ux"] },
      { id: "prob-3", title: "Sprint Scope Drift", type: "Problem", status: "New", tags: ["planning"] },
    ];

    // Excludes already-linked prob-1
    const allUnlinked = searchLinkableProblems(problems, "", ["prob-1"]);
    assert.deepEqual(
      allUnlinked.map((p) => p.id),
      ["prob-2", "prob-3"]
    );

    // Matches by title
    const byTitle = searchLinkableProblems(problems, "onboarding", ["prob-1"]);
    assert.deepEqual(
      byTitle.map((p) => p.id),
      ["prob-2"]
    );

    // Matches by tag
    const byTag = searchLinkableProblems(problems, "planning", []);
    assert.deepEqual(
      byTag.map((p) => p.id),
      ["prob-3"]
    );
  });

  it("normalizeIdeaItem preserves problemIds and tags cleanly", () => {
    const idea = normalizeIdeaItem({
      id: "idea-1",
      title: "  Faster incremental builds ",
      description: " Cache layers ",
      problemIds: ["prob-1", " "],
      tags: ["perf", "ci"],
    });
    assert.equal(idea.title, "Faster incremental builds");
    assert.equal(idea.description, "Cache layers");
    assert.deepEqual(idea.problemIds, ["prob-1"]);
    assert.deepEqual(idea.tags, ["perf", "ci"]);
  });
});
