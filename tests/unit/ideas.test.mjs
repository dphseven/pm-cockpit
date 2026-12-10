import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { searchLinkableProblems, normalizeIdeaItem, startIdeaFromProblem, buildGeminiIdeasPrompt } from "../../cockpit-app/src/planes/ideas.js";
import { getLinkedIdeasForProblem } from "../../cockpit-app/src/planes/opportunities.js";
import { store, ui, setBootState } from "../../cockpit-app/src/core/state.js";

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

  it("startIdeaFromProblem creates a linked idea, selects it, and resets status filter", async () => {
    store.ideasState = { ideas: [] };
    ui.ideasStatusFilter = "Promoted";
    ui.selectedIdeaId = null;
    setBootState("READY");
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, opts = {}) => ({
      ok: true,
      status: 201,
      json: async () => ({ ...JSON.parse(String(opts.body || "{}")), updatedAt: "t1" }),
    });
    try {
      const created = await startIdeaFromProblem({ id: "prob-42", title: "Slow CI" });
      assert.ok(created);
      assert.equal(created.title, "Idea: Slow CI");
      assert.deepEqual(created.problemIds, ["prob-42"]);
      assert.equal(ui.selectedIdeaId, created.id);
      assert.equal(ui.ideasStatusFilter, "all");
    } finally {
      globalThis.fetch = origFetch;
      setBootState("BOOTING");
    }
  });

  it("buildGeminiIdeasPrompt includes visible ideas, linked problems, and discovery evidence", () => {
    const prompt = buildGeminiIdeasPrompt(
      [
        {
          id: "idea-1",
          title: "Incremental Cache",
          description: "Cache unchanged modules across CI runs",
          status: "Exploring",
          problemIds: ["prob-1"],
          tags: ["ci"],
        },
      ],
      {
        problems: [
          {
            id: "prob-1",
            title: "Build Latency",
            type: "Problem",
            status: "Validated",
            origin: "Customer Discovery",
            summary: "CI builds take 18 minutes",
            linkedDiscovery: [{ discoveryId: "disc-1", relation: "supports", note: "Confirmed by 4 teams" }],
          },
        ],
        discoveryEntries: [
          { id: "disc-1", title: "Eng Lead Interview", date: "2026-12-01", persona: "Engineer", summary: "Waiting on CI kills flow" },
        ],
        statusFilter: "Exploring",
      }
    );

    assert.match(prompt, /Status: Exploring/);
    assert.match(prompt, /Incremental Cache/);
    assert.match(prompt, /Cache unchanged modules across CI runs/);
    assert.match(prompt, /Build Latency/);
    assert.match(prompt, /CI builds take 18 minutes/);
    assert.match(prompt, /Eng Lead Interview/);
    assert.match(prompt, /Waiting on CI kills flow/);
  });

  it("getLinkedIdeasForProblem returns only ideas linked to the given problem ID", () => {
    const ideas = [
      { id: "i1", title: "Idea A", problemIds: ["prob-1"] },
      { id: "i2", title: "Idea B", problemIds: ["prob-2"] },
      { id: "i3", title: "Idea C", problemIds: ["prob-2", "prob-1"] },
    ];
    const linked = getLinkedIdeasForProblem("prob-1", ideas);
    assert.deepEqual(
      linked.map((i) => i.id),
      ["i1", "i3"]
    );
  });
});
