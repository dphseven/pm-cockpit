import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { parseTimestampMs, resolveUpstreamLineage, searchLinkableProblems } from "../../cockpit-app/src/core/lineage.js";

describe("core/lineage", () => {
  describe("parseTimestampMs", () => {
    it("parses YYYY-MM-DD as UTC midnight and ISO timestamps", () => {
      assert.equal(parseTimestampMs("2026-12-03"), Date.UTC(2026, 11, 3, 0, 0, 0, 0));
      assert.equal(parseTimestampMs("  2026-12-03  "), Date.UTC(2026, 11, 3, 0, 0, 0, 0));
      assert.equal(parseTimestampMs("2026-12-03T15:05:00.000Z"), Date.UTC(2026, 11, 3, 15, 5, 0, 0));
    });

    it("returns null for non-strings, empty strings, and malformed timestamps", () => {
      assert.equal(parseTimestampMs(null), null);
      assert.equal(parseTimestampMs(undefined), null);
      assert.equal(parseTimestampMs(12345), null);
      assert.equal(parseTimestampMs(""), null);
      assert.equal(parseTimestampMs("   "), null);
      assert.equal(parseTimestampMs("not-a-date"), null);
    });
  });

  describe("resolveUpstreamLineage", () => {
    it("returns empty nodes for unknown targetType or empty/non-string targetId", () => {
      assert.deepEqual(resolveUpstreamLineage("discovery", "d1", {}), {
        targetType: "discovery",
        targetId: "d1",
        nodes: [],
      });
      assert.deepEqual(resolveUpstreamLineage("", "p1"), {
        targetType: "",
        targetId: "p1",
        nodes: [],
      });
      assert.deepEqual(resolveUpstreamLineage("problem", ""), {
        targetType: "problem",
        targetId: "",
        nodes: [],
      });
      assert.deepEqual(resolveUpstreamLineage("idea", "   "), {
        targetType: "idea",
        targetId: "   ",
        nodes: [],
      });
      assert.deepEqual(resolveUpstreamLineage("intent", /** @type {any} */ (null)), {
        targetType: "intent",
        targetId: "",
        nodes: [],
      });
    });

    it("emits missing current placeholder when target entity is absent or collections are invalid", () => {
      assert.deepEqual(resolveUpstreamLineage("problem", "prob-missing", /** @type {any} */ (null)), {
        targetType: "problem",
        targetId: "prob-missing",
        nodes: [
          {
            type: "problem",
            id: "prob-missing",
            title: "Missing Problem (prob-missing)",
            missing: true,
            timestamp: "",
            timestampMs: null,
            promotedAt: "",
            status: "",
            subType: "Problem",
            persona: "",
            relation: "",
            note: "",
            tags: [],
            isCurrent: true,
          },
        ],
      });

      assert.deepEqual(resolveUpstreamLineage("idea", "idea-missing", {}), {
        targetType: "idea",
        targetId: "idea-missing",
        nodes: [
          {
            type: "idea",
            id: "idea-missing",
            title: "Missing Solution (idea-missing)",
            missing: true,
            timestamp: "",
            timestampMs: null,
            promotedAt: "",
            status: "",
            subType: "",
            persona: "",
            relation: "",
            note: "",
            tags: [],
            isCurrent: true,
          },
        ],
      });

      assert.deepEqual(resolveUpstreamLineage("intent", "int-missing", {}), {
        targetType: "intent",
        targetId: "int-missing",
        nodes: [
          {
            type: "intent",
            id: "int-missing",
            title: "Missing Intent (int-missing)",
            missing: true,
            timestamp: "",
            timestampMs: null,
            promotedAt: "",
            status: "",
            subType: "",
            persona: "",
            relation: "",
            note: "",
            tags: [],
            isCurrent: true,
          },
        ],
      });
    });

    it("resolves problem lineage with forward linkedDiscovery, reverse linkedProblems, and dangling discovery IDs", () => {
      const result = resolveUpstreamLineage("problem", "prob-1", {
        problems: [
          /** @type {any} */ (null),
          { id: "", title: "Ignored empty id" },
          {
            id: "prob-1",
            title: "Permission confusion",
            type: "Opportunity",
            status: "Validated",
            createdAt: "2026-12-04T10:00:00.000Z",
            tags: ["auth"],
            linkedDiscovery: [
              null,
              { discoveryId: "" },
              { discoveryId: "disc-1", relation: "supports", note: "  Admin interview  " },
              { discoveryId: "disc-ghost", relation: "contradicts", note: "Deleted log" },
              { discoveryId: "disc-other-rel", relation: "invalid", note: 123 },
            ],
          },
        ],
        discoveryEntries: [
          null,
          { id: "", title: "Bad" },
          {
            id: "disc-1",
            title: "Admin Interview",
            date: "2026-12-02",
            type: "Interview",
            persona: "Admin",
            linkedProblems: ["prob-1"],
            tags: ["onboarding"],
          },
          {
            id: "disc-2",
            title: "Support Ticket Review",
            createdAt: "2026-12-01T08:00:00.000Z",
            linkedProblems: ["prob-1"],
          },
          {
            id: "disc-other-rel",
            title: "",
            date: "",
            linkedProblems: [],
          },
        ],
      });

      assert.equal(result.targetType, "problem");
      assert.equal(result.targetId, "prob-1");
      assert.deepEqual(
        result.nodes.map((n) => ({
          id: n.id,
          type: n.type,
          missing: n.missing,
          relation: n.relation,
          note: n.note,
          isCurrent: n.isCurrent,
        })),
        [
          { id: "disc-2", type: "discovery", missing: false, relation: "", note: "", isCurrent: false },
          {
            id: "disc-1",
            type: "discovery",
            missing: false,
            relation: "supports",
            note: "Admin interview",
            isCurrent: false,
          },
          { id: "prob-1", type: "problem", missing: false, relation: "", note: "", isCurrent: true },
          {
            id: "disc-ghost",
            type: "discovery",
            missing: true,
            relation: "contradicts",
            note: "Deleted log",
            isCurrent: false,
          },
          { id: "disc-other-rel", type: "discovery", missing: false, relation: "", note: "", isCurrent: false },
        ]
      );
      assert.equal(result.nodes[1].subType, "Interview");
      assert.equal(result.nodes[1].persona, "Admin");
      assert.deepEqual(result.nodes[1].tags, ["onboarding"]);
      assert.equal(result.nodes[2].subType, "Opportunity");
      assert.equal(result.nodes[2].status, "Validated");
    });

    it("resolves idea lineage with 0 problems, multiple problems, dangling problems, and merged discovery relation/notes", () => {
      const standaloneIdea = resolveUpstreamLineage("idea", "idea-0", {
        ideas: [{ id: "idea-0", title: "Standalone", status: "New", createdAt: "2026-12-05T09:00:00Z" }],
      });
      assert.equal(standaloneIdea.nodes.length, 1);
      assert.equal(standaloneIdea.nodes[0].isCurrent, true);
      assert.equal(standaloneIdea.nodes[0].promotedAt, "");

      const bareIdea = resolveUpstreamLineage("idea", "idea-bare", {
        ideas: [{ id: "idea-bare", title: "" }],
      });
      assert.equal(bareIdea.nodes[0].title, "");
      assert.equal(bareIdea.nodes[0].timestamp, "");
      assert.equal(bareIdea.nodes[0].status, "");

      const richIdea = resolveUpstreamLineage("idea", "idea-1", {
        ideas: [
          {
            id: "idea-1",
            title: "Role Matrix",
            status: "Promoted",
            promotedAt: "2026-12-10T12:00:00.000Z",
            createdAt: "2026-12-05T09:00:00.000Z",
            problemIds: ["prob-1", "prob-1", "", /** @type {any} */ (null), "prob-2", "prob-missing"],
            tags: ["ux"],
          },
        ],
        problems: [
          {
            id: "prob-1",
            title: "Problem One",
            createdAt: "2026-12-03T10:00:00.000Z",
            linkedDiscovery: [
              { discoveryId: "disc-shared", relation: "supports", note: "Note A" },
              { discoveryId: "disc-contra-first", relation: "contradicts", note: "Contra" },
            ],
          },
          {
            id: "prob-2",
            title: "",
            createdAt: "2026-12-04T10:00:00.000Z",
            linkedDiscovery: [
              { discoveryId: "disc-shared", relation: "contradicts", note: "Note B" },
              { discoveryId: "disc-contra-first", relation: "supports", note: "Contra" },
              { discoveryId: "disc-reverse-then-supports", relation: "supports", note: "Later support" },
            ],
          },
        ],
        discoveryEntries: [
          {
            id: "disc-shared",
            title: "Shared Interview",
            date: "2026-12-01",
            linkedProblems: ["prob-1", "prob-2"],
          },
          {
            id: "disc-contra-first",
            title: "Contradiction First",
            date: "2026-12-02",
          },
          {
            id: "disc-reverse-then-supports",
            title: "Reverse First",
            date: "2026-12-02",
            linkedProblems: ["prob-1"],
          },
        ],
      });

      const byId = new Map(richIdea.nodes.map((n) => [n.id, n]));
      assert.equal(byId.get("disc-shared")?.relation, "contradicts");
      assert.equal(byId.get("disc-shared")?.note, "Note A · Note B");
      assert.equal(byId.get("disc-contra-first")?.relation, "contradicts");
      assert.equal(byId.get("disc-contra-first")?.note, "Contra");
      assert.equal(byId.get("disc-reverse-then-supports")?.relation, "supports");
      assert.equal(byId.get("disc-reverse-then-supports")?.note, "Later support");
      assert.equal(byId.get("prob-missing")?.missing, true);
      assert.equal(byId.get("prob-missing")?.title, "Missing Problem (prob-missing)");
      assert.equal(byId.get("prob-2")?.subType, "Problem");
      assert.equal(byId.get("idea-1")?.promotedAt, "2026-12-10T12:00:00.000Z");
      assert.equal(byId.get("idea-1")?.timestamp, "2026-12-10T12:00:00.000Z");
    });

    it("resolves intent lineage across sourceIdeaId, reverse promotedIntentId, multiple ideas on same problem, and linkedIntentIds", () => {
      const result = resolveUpstreamLineage("intent", "int-1", {
        intents: [
          {
            id: "int-1",
            title: "Ship Unified Permissions",
            status: "in-progress",
            sourceIdeaId: "idea-src",
            problemIds: ["prob-direct", "prob-missing-2", ""],
            createdAt: "2026-12-11T12:00:00.000Z",
          },
          {
            id: "int-no-meta",
            title: "",
          },
        ],
        ideas: [
          null,
          {
            id: "idea-src",
            title: "Source Idea",
            status: "Promoted",
            promotedIntentId: "int-1",
            promotedAt: "2026-12-10T09:00:00.000Z",
            problemIds: ["prob-shared"],
          },
          {
            id: "idea-extra",
            title: "Second Idea For Same Intent",
            status: "Promoted",
            promotedIntentId: "int-1",
            createdAt: "2026-12-09T09:00:00.000Z",
            problemIds: ["prob-shared"],
          },
        ],
        problems: [
          {
            id: "prob-shared",
            title: "Shared Problem",
            createdAt: "2026-12-03T10:00:00.000Z",
            linkedDiscovery: [{ discoveryId: "disc-1", relation: "supports", note: "N1" }],
          },
          {
            id: "prob-direct",
            title: "Direct Intent Problem",
            createdAt: "2026-12-04T10:00:00.000Z",
          },
          {
            id: "prob-reverse",
            title: "Reverse Linked Problem",
            createdAt: "2026-12-05T10:00:00.000Z",
            linkedIntentIds: ["int-1"],
          },
        ],
        discoveryEntries: [
          {
            id: "disc-1",
            title: "Discovery One",
            date: "2026-12-01",
            linkedProblems: ["prob-shared"],
          },
        ],
      });

      assert.deepEqual(
        result.nodes.map((n) => `${n.type}:${n.id}`),
        [
          "discovery:disc-1",
          "problem:prob-shared",
          "problem:prob-direct",
          "problem:prob-reverse",
          "idea:idea-extra",
          "idea:idea-src",
          "intent:int-1",
          "problem:prob-missing-2",
        ]
      );
      assert.equal(result.nodes.find((n) => n.id === "int-1")?.isCurrent, true);

      // Missing sourceIdeaId on intent + minimal intent without optional arrays
      const missingIdeaRef = resolveUpstreamLineage("intent", "int-2", {
        intents: [{ id: "int-2", title: "", sourceIdeaId: "idea-dangling" }],
      });
      assert.deepEqual(
        missingIdeaRef.nodes.map((n) => ({ id: n.id, missing: n.missing, isCurrent: n.isCurrent })),
        [
          { id: "idea-dangling", missing: true, isCurrent: false },
          { id: "int-2", missing: false, isCurrent: true },
        ]
      );
    });

    it("sorts deterministically across timestamps, missing timestamps, stageRank, and id ties", () => {
      const sameTs = "2026-12-05T10:00:00.000Z";
      const result = resolveUpstreamLineage("intent", "int-tie", {
        intents: [{ id: "int-tie", title: "Intent", createdAt: sameTs, sourceIdeaId: "idea-tie", problemIds: ["prob-b", "prob-a", "prob-null-2", "prob-null-1"] }],
        ideas: [{ id: "idea-tie", title: "Idea", createdAt: sameTs, problemIds: [] }],
        problems: [
          { id: "prob-b", title: "Prob B", createdAt: sameTs, linkedDiscovery: [{ discoveryId: "disc-tie", relation: "supports", note: "" }] },
          { id: "prob-a", title: "Prob A", createdAt: sameTs },
          { id: "prob-null-2", title: "Null 2", createdAt: "bad-date" },
          { id: "prob-null-1", title: "Null 1", createdAt: "" },
        ],
        discoveryEntries: [{ id: "disc-tie", title: "Disc Tie", date: sameTs }],
      });

      assert.deepEqual(
        result.nodes.map((n) => `${n.type}:${n.id}`),
        [
          "discovery:disc-tie",
          "problem:prob-a",
          "problem:prob-b",
          "idea:idea-tie",
          "intent:int-tie",
          "problem:prob-null-1",
          "problem:prob-null-2",
        ]
      );
    });

    it("maps Problem/Opportunity summary into lineage node note as plain text", () => {
      const result = resolveUpstreamLineage("idea", "idea-1", {
        problems: [
          {
            id: "prob-html",
            title: "HTML summary",
            type: "Opportunity",
            status: "Validated",
            summary: "<p>Teams need <strong>faster</strong> handoff visibility.</p>",
            createdAt: "2026-11-25",
          },
          {
            id: "prob-empty",
            title: "Non-string summary",
            type: "Problem",
            status: "New",
            summary: null,
            createdAt: "2026-11-26",
          },
        ],
        ideas: [
          {
            id: "idea-1",
            title: "Heatmap overlay",
            problemIds: ["prob-html", "prob-empty"],
            createdAt: "2026-12-05",
          },
        ],
      });

      const byId = new Map(result.nodes.map((n) => [n.id, n]));
      assert.equal(byId.get("prob-html")?.note, "Teams need faster handoff visibility.");
      assert.equal(byId.get("prob-empty")?.note, "");
      assert.equal(byId.get("idea-1")?.note, "");
    });
  });

  describe("searchLinkableProblems", () => {
    it("handles non-array problems, null linkedIds, and items without tags", () => {
      assert.deepEqual(searchLinkableProblems(/** @type {any} */ (null), "q", /** @type {any} */ (null)), []);
      const items = [
        null,
        { id: "", title: "No ID" },
        { id: "p-1", title: "Alpha Issue", type: "Problem", status: "New" },
        { id: "p-2", title: "Beta Issue", tags: ["latency"] },
      ];
      const res = searchLinkableProblems(/** @type {any} */ (items), "alpha", /** @type {any} */ (null));
      assert.deepEqual(res.map((p) => p.id), ["p-1"]);
    });
  });
});
