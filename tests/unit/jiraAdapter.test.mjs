import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { ENV } from "../../cockpit-app/src/core/env.js";
import { normalizeSpanInput } from "../../cockpit-app/src/core/span.js";
import {
  getIssueBrowseUrl,
  buildRequestOptions,
  extractPiSpanFromJiraItem,
  normalizeJiraPayload,
  htmlToJiraWiki,
  searchIssues,
  createIssue,
  updateIssueStatus,
  getPiCalendar,
} from "../../cockpit-app/src/integrations/jiraAdapter.default.js";

describe("integrations/jiraAdapter", () => {
  beforeEach(() => {
    ENV.jira = null;
    globalThis.CockpitCore = { ENV, normalizeSpanInput };
  });

  it("getIssueBrowseUrl trims trailing slashes and encodes key", () => {
    assert.equal(getIssueBrowseUrl("https://jira.example.com/", "PROJ-123"), "https://jira.example.com/browse/PROJ-123");
    assert.equal(getIssueBrowseUrl("", "PROJ-123"), "");
  });

  it("buildRequestOptions enforces Bearer PAT token for v2-token mode", () => {
    const pat = buildRequestOptions({ token: "pat-123" });
    assert.equal(pat.headers.Authorization, "Bearer pat-123");

    assert.throws(() => buildRequestOptions({}), /token/);
  });

  it("extractPiSpanFromJiraItem extracts PI from fixVersions and labels", () => {
    const span = extractPiSpanFromJiraItem({
      fields: {
        fixVersions: [{ name: "Release 26.8" }],
        labels: ["pi-26.9", "backend"],
      },
    });
    assert.deepEqual(span, { start: "PI 26.8", end: "PI 26.9" });
  });

  it("normalizeJiraPayload normalizes Jira REST v2/v3 issues and flat payloads", () => {
    const normalized = normalizeJiraPayload(
      {
        issues: [
          {
            key: "PM-1",
            fields: {
              summary: "Ship feature",
              issuetype: { name: "Epic" },
              status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
              assignee: { displayName: "Ada" },
              priority: { name: "High" },
              fixVersions: [{ name: "PI 26.8" }],
            },
          },
        ],
      },
      "https://jira.example.com/"
    );

    assert.deepEqual(normalized, [
      {
        key: "PM-1",
        summary: "Ship feature",
        type: "Epic",
        status: "In Progress",
        statusCategory: "inprogress",
        assignee: "Ada",
        priority: "High",
        start: "PI 26.8",
        end: "PI 26.8",
        url: "https://jira.example.com/browse/PM-1",
      },
    ]);

    assert.throws(() => normalizeJiraPayload({ unexpected: true }), /Expected a Jira REST response/);
  });

  it("searchIssues, createIssue, and updateIssueStatus call ENV.jira.fetch with expected endpoints", async () => {
    const calls = [];
    ENV.jira = {
      fetch: async (url, opts) => {
        calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
        if (url.includes("/search")) {
          return { ok: true, json: async () => ({ issues: [{ key: "PM-2", fields: { summary: "Found" } }] }) };
        }
        if (url.endsWith("/issue")) {
          return { ok: true, json: async () => ({ key: "PM-3" }) };
        }
        if (url.endsWith("/transitions") && opts.method === "GET") {
          return { ok: true, json: async () => ({ transitions: [{ id: "42", name: "Done" }] }) };
        }
        return { ok: true, json: async () => ({}) };
      },
    };

    const config = { baseUrl: "https://jira.example.com", apiMode: "v2-token", token: "t", jql: "project=PM" };
    const results = await searchIssues(config);
    assert.equal(results[0].key, "PM-2");

    const created = await createIssue(config, {
      projectKey: "PM",
      type: "Task",
      summary: "New",
      description: "Desc",
      priority: "P1",
    });
    assert.equal(created.key, "PM-3");

    await updateIssueStatus(config, { key: "PM-3", newStatus: "Done", comment: "Shipped" });
    assert.equal(calls.length, 5);
    assert.equal(calls[3].body.transition.id, "42");
    assert.equal(calls[4].body.body, "Shipped");
  });

  it("htmlToJiraWiki converts rich HTML to Jira Wiki Markup", () => {
    assert.equal(htmlToJiraWiki(""), "");
    assert.equal(htmlToJiraWiki("Plain text"), "Plain text");
    assert.equal(
      htmlToJiraWiki("<p><b>Goal:</b> ship <i>fast</i></p><ul><li>First</li><li>Second<ul><li>Nested</li></ul></li></ul><ol><li>Step 1</li></ol><p>See <a href=\"https://example.com\">Docs</a></p>"),
      "*Goal:* ship _fast_\n* First\n* Second\n** Nested\n# Step 1\nSee [Docs|https://example.com]"
    );
  });

  it("jiraFetch routes through ENV.jira.proxyUrl with X-Jira-Target header", async () => {
    const origFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url, opts) => {
      seen.push({ url, headers: opts.headers });
      return { ok: true, json: async () => ({ issues: [] }) };
    };
    try {
      ENV.jira = { proxyUrl: "/mock-jira-proxy" };
      await searchIssues({ baseUrl: "https://jira.example.com", token: "t", jql: "project=PM" });
      assert.equal(seen.length, 1);
      assert.equal(seen[0].url, "/mock-jira-proxy");
      assert.match(seen[0].headers["X-Jira-Target"], /^https:\/\/jira\.example\.com\/rest\/api\/2\/search\?/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("throws descriptive errors on HTTP failures and missing transitions", async () => {
    ENV.jira = {
      fetch: async (url) => {
        if (url.includes("/transitions")) {
          return { ok: true, json: async () => ({ transitions: [{ id: "1", name: "In Progress" }] }) };
        }
        return { ok: false, status: 403, statusText: "Forbidden" };
      },
    };

    const config = { baseUrl: "https://jira.example.com", apiMode: "v2-token", token: "t", jql: "project=PM" };
    await assert.rejects(() => searchIssues(config), /HTTP 403 Forbidden/);
    await assert.rejects(
      () => createIssue(config, { projectKey: "PM", type: "Task", summary: "X", description: "", priority: "P1" }),
      /HTTP 403 Forbidden/
    );
    await assert.rejects(
      () => updateIssueStatus(config, { key: "PM-1", newStatus: "Done" }),
      /No transition found for "Done"/
    );
  });

  it("getPiCalendar returns empty array by default", async () => {
    const sprints = await getPiCalendar({ baseUrl: "https://jira.example.com", token: "t" });
    assert.deepEqual(sprints, []);
  });
});
