import { describe, it } from "node:test";
import assert from "node:assert/strict";

globalThis.document = globalThis.document || {
  getElementById: () => null,
  querySelectorAll: () => [],
};

const {
  buildGeminiEntryPrompt,
  isDiscoveryEntryAnalyzed,
  parseDiscoveryAnalysisPayloads,
} = await import("../../cockpit-app/src/planes/discovery.js");

describe("discovery analysis prompt & ingestion", () => {
  const sampleEntry = {
    id: "disc-1",
    title: "Kara Danvers — UI Capabilities",
    date: "2026-12-10",
    persona: "PM",
    type: "Interview",
    linkedProblems: ["prob-1"],
    tags: ["ui", "workflow"],
    summary: "Users struggle with multi-step exports.",
    rawNotes: "Quote: I have to click 5 times to export.",
  };

  it("buildGeminiEntryPrompt requests minified JSON with summary in a codeblock and includes entry details", () => {
    const prompt = buildGeminiEntryPrompt(sampleEntry);
    assert.match(prompt, /minified JSON inside a single ```json codeblock/);
    assert.match(prompt, /"summary":"string"/);
    assert.match(prompt, /Title: Kara Danvers — UI Capabilities/);
    assert.match(prompt, /Linked Problems\/Opportunities: prob-1/);
    assert.match(prompt, /Tags: ui, workflow/);
    assert.match(prompt, /Users struggle with multi-step exports\./);
    assert.match(prompt, /Quote: I have to click 5 times to export\./);
  });

  it("buildGeminiEntryPrompt handles missing optional fields", () => {
    const prompt = buildGeminiEntryPrompt({
      id: "disc-2",
      title: "Empty Entry",
      date: "2026-12-10",
      persona: "PM",
      type: "Interview",
    });
    assert.match(prompt, /Linked Problems\/Opportunities: None/);
    assert.match(prompt, /Tags: None/);
    assert.match(prompt, /\(none\)/);
  });

  it("parseDiscoveryAnalysisPayloads rejects empty or whitespace-only input", () => {
    assert.deepEqual(parseDiscoveryAnalysisPayloads("", sampleEntry), {
      error: "Paste JSON analysis results first.",
      items: [],
      summary: "",
    });
    assert.deepEqual(parseDiscoveryAnalysisPayloads("   \n\t ", sampleEntry), {
      error: "Paste JSON analysis results first.",
      items: [],
      summary: "",
    });
    assert.deepEqual(parseDiscoveryAnalysisPayloads(null, sampleEntry), {
      error: "Paste JSON analysis results first.",
      items: [],
      summary: "",
    });
  });

  it("parseDiscoveryAnalysisPayloads rejects invalid JSON", () => {
    assert.deepEqual(parseDiscoveryAnalysisPayloads("{bad json", sampleEntry), {
      error: "Invalid JSON. Please check the pasted output.",
      items: [],
      summary: "",
    });
  });

  it("parseDiscoveryAnalysisPayloads rejects non-object JSON (arrays, primitives, null)", () => {
    for (const raw of ["[]", "null", '"hello"', "123", "true"]) {
      assert.deepEqual(parseDiscoveryAnalysisPayloads(raw, sampleEntry), {
        error: "Expected a JSON object with problems/opportunities.",
        items: [],
        summary: "",
      });
    }
  });

  it("parseDiscoveryAnalysisPayloads rejects objects with no valid problems, opportunities, or summary", () => {
    assert.deepEqual(parseDiscoveryAnalysisPayloads("{}", sampleEntry), {
      error: "No valid problems or opportunities found in JSON.",
      items: [],
      summary: "",
    });
    assert.deepEqual(
      parseDiscoveryAnalysisPayloads(
        JSON.stringify({
          summary: "   ",
          problems: [null, "str", { title: "   " }],
          opportunities: "not-an-array",
        }),
        sampleEntry
      ),
      {
        error: "No valid problems or opportunities found in JSON.",
        items: [],
        summary: "",
      }
    );
  });

  it("parseDiscoveryAnalysisPayloads strips ```json codeblock fences and normalizes valid items and summary", () => {
    const raw = [
      "```json",
      JSON.stringify({
        summary: "  Interviewee needs faster exports.  ",
        problems: [
          {
            title: "  Slow export flow  ",
            summary: "Takes 5 clicks",
            tags: ["export", "", null, " ux "],
            evidence: "I have to click 5 times",
          },
          { title: "" },
        ],
        opportunities: [
          {
            title: "One-click export",
          },
        ],
      }),
      "```",
    ].join("\n");

    const result = parseDiscoveryAnalysisPayloads(raw, sampleEntry);
    assert.equal(result.error, null);
    assert.equal(result.summary, "Interviewee needs faster exports.");
    assert.equal(result.items.length, 2);

    const [prob, opp] = result.items;
    assert.match(prob.id, /^prob-/);
    assert.equal(prob.type, "Problem");
    assert.equal(prob.title, "Slow export flow");
    assert.equal(prob.summary, "Takes 5 clicks");
    assert.equal(prob.origin, "Customer Discovery");
    assert.equal(prob.source, "Kara Danvers — UI Capabilities");
    assert.equal(prob.status, "New");
    assert.deepEqual(prob.tags, ["export", "ux"]);
    assert.deepEqual(prob.linkedDiscovery, [
      {
        discoveryId: "disc-1",
        relation: "supports",
        note: "I have to click 5 times",
      },
    ]);

    assert.equal(opp.type, "Opportunity");
    assert.equal(opp.title, "One-click export");
    assert.equal(opp.summary, "");
    assert.deepEqual(opp.tags, []);
    assert.deepEqual(opp.linkedDiscovery, [
      {
        discoveryId: "disc-1",
        relation: "supports",
        note: "",
      },
    ]);
  });

  it("parseDiscoveryAnalysisPayloads accepts summary-only JSON", () => {
    const raw = JSON.stringify({ summary: "Main takeaway from the call." });
    const result = parseDiscoveryAnalysisPayloads(raw, sampleEntry);
    assert.equal(result.error, null);
    assert.equal(result.summary, "Main takeaway from the call.");
    assert.deepEqual(result.items, []);
  });

  it("parseDiscoveryAnalysisPayloads handles missing entry metadata gracefully", () => {
    const raw = JSON.stringify({
      problems: [{ title: "Missing entry context" }],
    });
    const result = parseDiscoveryAnalysisPayloads(raw, null);
    assert.equal(result.error, null);
    assert.equal(result.summary, "");
    assert.equal(result.items[0].source, "");
    assert.equal(result.items[0].linkedDiscovery[0].discoveryId, "");
  });

  it("isDiscoveryEntryAnalyzed detects Analyzed backlog items and linked problems", () => {
    const entry = { id: "disc-1", backlogId: "bl-1" };
    assert.equal(isDiscoveryEntryAnalyzed(null, [], []), false);
    assert.equal(isDiscoveryEntryAnalyzed(entry, [{ id: "bl-1", status: "Ready for Analysis" }], []), false);
    assert.equal(isDiscoveryEntryAnalyzed(entry, [{ id: "bl-1", status: "Analyzed" }], []), true);
    assert.equal(
      isDiscoveryEntryAnalyzed({ id: "disc-2" }, [{ id: "bl-2", discoveryId: "disc-2", status: "Analyzed" }], []),
      true
    );
    assert.equal(
      isDiscoveryEntryAnalyzed({ id: "disc-3" }, [], [
        { id: "prob-1", linkedDiscovery: [{ discoveryId: "disc-3", relation: "supports", note: "" }] },
      ]),
      true
    );
    assert.equal(
      isDiscoveryEntryAnalyzed({ id: "disc-4" }, [], [
        { id: "prob-1", linkedDiscovery: [{ discoveryId: "other", relation: "supports", note: "" }] },
      ]),
      false
    );
  });
});
