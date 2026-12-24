import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ContractError,
  validateEnvResponse,
  validateCollectionGetResponse,
  validateNotesIndexResponse,
  validateNoteGetResponse,
  validateCreateItemPayload,
  validatePatchPayload,
  validateCreateNotePayload,
  validatePatchNotePayload,
  validatePromoteIdeaPayload,
  validatePromoteIdeaResponse,
} from "../../cockpit-app/src/core/contracts.js";

/** @param {string} name */
function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(`../../contract-fixtures/${name}`, import.meta.url), "utf8"));
}

describe("core/contracts", () => {
  describe("validateEnvResponse", () => {
    it("accepts valid env responses including null jira", () => {
      const valid = { mode: "standalone", envLabel: "LOCAL", jira: null, capabilities: { jiraSync: true } };
      assert.deepEqual(validateEnvResponse(valid), valid);
      assert.deepEqual(validateEnvResponse({}), {});
    });

    it("rejects non-object, bad optional strings, bad jira, and bad capabilities", () => {
      assert.throws(() => validateEnvResponse(null), ContractError);
      assert.throws(() => validateEnvResponse([]), ContractError);
      assert.throws(() => validateEnvResponse({ mode: 123 }), ContractError);
      assert.throws(() => validateEnvResponse({ jira: "bad" }), ContractError);
      assert.throws(() => validateEnvResponse({ capabilities: [] }), ContractError);
    });
  });

  describe("validateCollectionGetResponse", () => {
    it("validates todos, problems, ideas", () => {
      assert.deepEqual(validateCollectionGetResponse("todos", [{ id: "1", text: "Buy milk" }]), [
        { id: "1", text: "Buy milk" },
      ]);
      assert.deepEqual(validateCollectionGetResponse("problems", [{ id: "p1", title: "Slow" }]), [
        { id: "p1", title: "Slow" },
      ]);
      assert.deepEqual(validateCollectionGetResponse("ideas", [{ id: "i1", title: "Fast" }]), [
        { id: "i1", title: "Fast" },
      ]);
    });

    it("rejects malformed array collections", () => {
      assert.throws(() => validateCollectionGetResponse("todos", {}), ContractError);
      assert.throws(() => validateCollectionGetResponse("todos", [null]), ContractError);
      assert.throws(() => validateCollectionGetResponse("todos", [{ id: "", text: "x" }]), ContractError);
      assert.throws(() => validateCollectionGetResponse("todos", [{ id: "1", text: 42 }]), ContractError);
      assert.throws(() => validateCollectionGetResponse("problems", "bad"), ContractError);
      assert.throws(() => validateCollectionGetResponse("ideas", [{ id: "1" }]), ContractError);
    });

    it("validates discovery, intent, profile, prefs, jira", () => {
      const disc = {
        entries: [{ id: "d1", title: "Call", date: "2026-01-01" }],
        backlog: [{ id: "b1", title: "Lead" }],
      };
      assert.deepEqual(validateCollectionGetResponse("discovery", disc), disc);
      const intent = { operatingFocus: "Ship", intents: [{ id: "in1", title: "V2" }] };
      assert.deepEqual(validateCollectionGetResponse("intent", intent), intent);
      assert.deepEqual(validateCollectionGetResponse("profile", { name: "PM", team: "Core" }), {
        name: "PM",
        team: "Core",
      });
      assert.deepEqual(
        validateCollectionGetResponse("prefs", {
          intentCompact: true,
          discovery: { weeklyTarget: 2, quarterlyTarget: 25 },
        }),
        { intentCompact: true, discovery: { weeklyTarget: 2, quarterlyTarget: 25 } }
      );
      assert.deepEqual(validateCollectionGetResponse("jira", { config: {}, issues: [], lastSyncedAt: "" }), {
        config: {},
        issues: [],
        lastSyncedAt: "",
      });
      assert.deepEqual(validateCollectionGetResponse("jira", {}), {});
    });

    it("rejects malformed nested/singleton collections and unknown names", () => {
      assert.throws(() => validateCollectionGetResponse("discovery", null), ContractError);
      assert.throws(() => validateCollectionGetResponse("discovery", { entries: "bad", backlog: [] }), ContractError);
      assert.throws(() => validateCollectionGetResponse("discovery", { entries: [], backlog: "bad" }), ContractError);
      assert.throws(
        () => validateCollectionGetResponse("discovery", { entries: [{ id: "d1", title: "x" }], backlog: [] }),
        ContractError
      );
      assert.throws(() => validateCollectionGetResponse("intent", []), ContractError);
      assert.throws(() => validateCollectionGetResponse("intent", { intents: "bad" }), ContractError);
      assert.throws(() => validateCollectionGetResponse("profile", null), ContractError);
      assert.throws(() => validateCollectionGetResponse("profile", { name: 1 }), ContractError);
      assert.throws(() => validateCollectionGetResponse("prefs", "bad"), ContractError);
      assert.deepEqual(validateCollectionGetResponse("prompts", { updatedAt: "", templates: {} }), {
        updatedAt: "",
        templates: {},
      });
      assert.deepEqual(validateCollectionGetResponse("prompts", {}), {});
      assert.throws(() => validateCollectionGetResponse("prompts", null), ContractError);
      assert.throws(() => validateCollectionGetResponse("prompts", { templates: "bad" }), ContractError);
      assert.throws(() => validateCollectionGetResponse("jira", null), ContractError);
      assert.throws(() => validateCollectionGetResponse("jira", { config: "bad" }), ContractError);
      assert.throws(() => validateCollectionGetResponse("jira", { issues: "bad" }), ContractError);
      assert.throws(() => validateCollectionGetResponse("unknown", {}), ContractError);
    });
  });

  describe("notes response validators", () => {
    it("validates notes index and note get responses", () => {
      const idx = [{ slug: "note-1", title: "One", updatedAt: "2026-01-01T00:00:00Z" }];
      assert.deepEqual(validateNotesIndexResponse(idx), idx);
      const note = { slug: "note-1", title: "One", content: "# Hi", updatedAt: "2026-01-01T00:00:00Z" };
      assert.deepEqual(validateNoteGetResponse(note), note);
    });

    it("rejects malformed notes responses", () => {
      assert.throws(() => validateNotesIndexResponse({}), ContractError);
      assert.throws(() => validateNotesIndexResponse([null]), ContractError);
      assert.throws(() => validateNotesIndexResponse([{ slug: "", title: "x", updatedAt: "" }]), ContractError);
      assert.throws(() => validateNoteGetResponse(null), ContractError);
      assert.throws(() => validateNoteGetResponse({ slug: "s", title: "t", content: 123, updatedAt: "" }), ContractError);
    });
  });

  describe("outbound command payload validators", () => {
    it("validates create payloads for all routeKinds", () => {
      assert.deepEqual(validateCreateItemPayload("todos", { text: "Do it" }), { text: "Do it" });
      assert.deepEqual(validateCreateItemPayload("todos", { id: "t1", text: "Do it" }), { id: "t1", text: "Do it" });
      assert.deepEqual(validateCreateItemPayload("problems", { title: "P" }), { title: "P" });
      assert.deepEqual(validateCreateItemPayload("ideas", { title: "I" }), { title: "I" });
      assert.deepEqual(validateCreateItemPayload("discovery.backlog", { title: "B" }), { title: "B" });
      assert.deepEqual(validateCreateItemPayload("intent.items", { title: "In" }), { title: "In" });
      assert.deepEqual(validateCreateItemPayload("discovery.entries", { title: "D", date: "2026-05-01" }), {
        title: "D",
        date: "2026-05-01",
      });
    });

    it("rejects malformed create payloads", () => {
      assert.throws(() => validateCreateItemPayload("todos", null), ContractError);
      assert.throws(() => validateCreateItemPayload("todos", { id: "", text: "x" }), ContractError);
      assert.throws(() => validateCreateItemPayload("todos", { text: "   " }), ContractError);
      assert.throws(() => validateCreateItemPayload("problems", { title: "" }), ContractError);
      assert.throws(() => validateCreateItemPayload("discovery.entries", { title: "D", date: "05/01/2026" }), ContractError);
      assert.throws(() => validateCreateItemPayload(/** @type {any} */ ("bad"), { title: "X" }), ContractError);
    });

    it("validates patch payloads and rejects missing expectedUpdatedAt or empty updates", () => {
      assert.deepEqual(validatePatchPayload({ expectedUpdatedAt: "", done: true }), {
        expectedUpdatedAt: "",
        done: true,
      });
      assert.throws(() => validatePatchPayload(null), ContractError);
      assert.throws(() => validatePatchPayload({ done: true }), ContractError);
      assert.throws(() => validatePatchPayload({ expectedUpdatedAt: 123, done: true }), ContractError);
      assert.throws(() => validatePatchPayload({ expectedUpdatedAt: "" }), ContractError);
    });

    it("validates createNote and patchNote payloads including blank-content guard", () => {
      assert.deepEqual(validateCreateNotePayload({ slug: "my-note_1", title: "T", content: "Body" }), {
        slug: "my-note_1",
        title: "T",
        content: "Body",
      });
      assert.deepEqual(validateCreateNotePayload({ content: "" }), { content: "" });
      assert.throws(() => validateCreateNotePayload(null), ContractError);
      assert.throws(() => validateCreateNotePayload({ slug: "bad/slug", content: "x" }), ContractError);
      assert.throws(() => validateCreateNotePayload({ title: 1, content: "x" }), ContractError);
      assert.throws(() => validateCreateNotePayload({ title: "T" }), ContractError);

      assert.deepEqual(validatePatchNotePayload({ expectedUpdatedAt: "t1", title: "New" }), {
        expectedUpdatedAt: "t1",
        title: "New",
      });
      assert.deepEqual(
        validatePatchNotePayload({ expectedUpdatedAt: "t1", content: "   ", forceEmpty: true }),
        { expectedUpdatedAt: "t1", content: "   ", forceEmpty: true }
      );
      assert.throws(() => validatePatchNotePayload({ expectedUpdatedAt: "t1", other: 1 }), ContractError);
      assert.throws(() => validatePatchNotePayload({ expectedUpdatedAt: "t1", content: "   " }), ContractError);
      assert.throws(() => validatePatchNotePayload({ expectedUpdatedAt: "t1", title: 123 }), ContractError);
    });

    it("validates promoteIdea payloads against fixtures and rejects invalid shapes", () => {
      const req = loadFixture("promote-idea.request.json");
      const standalone = loadFixture("promote-idea.standalone.request.json");
      assert.deepEqual(validatePromoteIdeaPayload(req), req);
      assert.deepEqual(validatePromoteIdeaPayload(standalone), standalone);
      assert.deepEqual(
        validatePromoteIdeaPayload({
          ideaId: "idea-1",
          expectedIdeaUpdatedAt: "",
          expectedProblemUpdatedAt: {},
        }),
        { ideaId: "idea-1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: {} }
      );
      assert.deepEqual(
        validatePromoteIdeaPayload({
          ideaId: "idea-1",
          expectedIdeaUpdatedAt: "",
          expectedProblemUpdatedAt: {},
          intent: { id: "int-custom", title: "Custom" },
        }),
        {
          ideaId: "idea-1",
          expectedIdeaUpdatedAt: "",
          expectedProblemUpdatedAt: {},
          intent: { id: "int-custom", title: "Custom" },
        }
      );

      assert.throws(() => validatePromoteIdeaPayload(null), ContractError);
      assert.throws(() => validatePromoteIdeaPayload({ ideaId: "", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: {} }), ContractError);
      assert.throws(() => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: 1, expectedProblemUpdatedAt: {} }), ContractError);
      assert.throws(() => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: [] }), ContractError);
      assert.throws(
        () => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: { p1: 123 } }),
        ContractError
      );
      assert.throws(
        () => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: {}, intent: "bad" }),
        ContractError
      );
      assert.throws(
        () => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: {}, intent: { id: "" } }),
        ContractError
      );
      assert.throws(
        () => validatePromoteIdeaPayload({ ideaId: "i1", expectedIdeaUpdatedAt: "", expectedProblemUpdatedAt: {}, intent: { title: 42 } }),
        ContractError
      );
    });

    it("validates promoteIdea responses against fixture and rejects invalid shapes", () => {
      const resp = loadFixture("promote-idea.response.json");
      assert.deepEqual(validatePromoteIdeaResponse(resp), resp);

      assert.throws(() => validatePromoteIdeaResponse(null), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, intent: null }), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, intent: { id: "", title: "X" } }), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, idea: null }), ContractError);
      assert.throws(
        () => validatePromoteIdeaResponse({ ...resp, idea: { ...resp.idea, status: "Exploring" } }),
        ContractError
      );
      assert.throws(
        () => validatePromoteIdeaResponse({ ...resp, idea: { ...resp.idea, promotedIntentId: "" } }),
        ContractError
      );
      assert.throws(
        () => validatePromoteIdeaResponse({ ...resp, idea: { ...resp.idea, promotedAt: 123 } }),
        ContractError
      );
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, updatedProblems: "bad" }), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, updatedProblems: [{ id: "", title: "P" }] }), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, missingProblemIds: "bad" }), ContractError);
      assert.throws(() => validatePromoteIdeaResponse({ ...resp, missingProblemIds: [123] }), ContractError);
    });
  });
});
