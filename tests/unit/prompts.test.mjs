import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PROMPTS,
  getDefaultPrompt,
  isPromptCustomized,
  renderPromptTemplate,
  resolvePromptTemplate,
} from "../../cockpit-app/src/core/prompts.js";

describe("core/prompts", () => {
  it("defines the four built-in Gemini prompts with placeholders", () => {
    assert.deepEqual(
      DEFAULT_PROMPTS.map((p) => p.id),
      ["discovery-stream", "discovery-entry", "opportunities", "ideas"]
    );
    for (const p of DEFAULT_PROMPTS) {
      assert.ok(p.title.length > 0);
      assert.ok(p.body.length > 0);
      assert.ok(p.placeholders.length > 0);
    }
  });

  describe("getDefaultPrompt", () => {
    it("returns matching definition or null for unknown id", () => {
      assert.equal(getDefaultPrompt("discovery-stream")?.id, "discovery-stream");
      assert.equal(getDefaultPrompt("discovery-entry")?.title, "Analyze Discovery Notes");
      assert.equal(getDefaultPrompt("does-not-exist"), null);
    });
  });

  describe("resolvePromptTemplate", () => {
    it("returns built-in defaults when overrides are missing or empty", () => {
      const def = getDefaultPrompt("ideas");
      assert.deepEqual(resolvePromptTemplate("ideas", undefined), { ...def });
      assert.deepEqual(resolvePromptTemplate("ideas", null), { ...def });
      assert.deepEqual(resolvePromptTemplate("ideas", {}), { ...def });
      assert.deepEqual(resolvePromptTemplate("ideas", { ideas: { title: "   " } }), { ...def });
    });

    it("merges custom title and body overrides", () => {
      const resolved = resolvePromptTemplate("discovery-stream", {
        "discovery-stream": { title: "  Custom Stream  ", body: "Custom: {{items}}" },
      });
      assert.equal(resolved.title, "Custom Stream");
      assert.equal(resolved.body, "Custom: {{items}}");
      assert.deepEqual(resolved.placeholders, getDefaultPrompt("discovery-stream")?.placeholders);
    });

    it("throws on unknown prompt id", () => {
      assert.throws(() => resolvePromptTemplate("missing", {}), /Unknown prompt id/);
    });
  });

  describe("isPromptCustomized", () => {
    it("detects title or body changes relative to defaults", () => {
      const def = getDefaultPrompt("opportunities");
      assert.equal(isPromptCustomized("missing", {}), false);
      assert.equal(isPromptCustomized("opportunities", null), false);
      assert.equal(isPromptCustomized("opportunities", {}), false);
      assert.equal(isPromptCustomized("opportunities", { opportunities: null }), false);
      assert.equal(
        isPromptCustomized("opportunities", { opportunities: { title: def?.title, body: def?.body } }),
        false
      );
      assert.equal(
        isPromptCustomized("opportunities", { opportunities: { title: "   " } }),
        false
      );
      assert.equal(
        isPromptCustomized("opportunities", { opportunities: { title: "My Opps" } }),
        true
      );
      assert.equal(
        isPromptCustomized("opportunities", { opportunities: { body: "Different body" } }),
        true
      );
    });
  });

  describe("renderPromptTemplate", () => {
    it("replaces known tokens, handles null/undefined, and leaves unknown tokens intact", () => {
      const result = renderPromptTemplate(
        "A={{a}} B={{b}} C={{c}} D={{unknown}}",
        { a: "hello", b: null, c: undefined }
      );
      assert.equal(result, "A=hello B= C= D={{unknown}}");
    });
  });
});
