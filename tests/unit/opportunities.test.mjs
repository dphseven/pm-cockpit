import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeProblemItem,
  getFilteredProblems,
  getLinkedIdeasForProblem,
  buildGeminiOpportunitiesPrompt,
  reopenProblem,
  openProblemById,
  renderOpportunities,
  bindOpportunitiesEvents,
  registerOpportunitiesHooks,
} from "../../cockpit-app/src/planes/opportunities.js";
import { store, ui, setBootState } from "../../cockpit-app/src/core/state.js";

function createMockElement(id = "", initial = {}) {
  const classes = new Set(initial.classes || []);
  const attrs = new Map();
  const listeners = new Map();
  return {
    id,
    value: initial.value ?? "",
    textContent: initial.textContent ?? "",
    innerHTML: initial.innerHTML ?? "",
    dataset: initial.dataset || {},
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) {
            classes.delete(c);
            return false;
          }
          classes.add(c);
          return true;
        }
        if (force) classes.add(c);
        else classes.delete(c);
        return Boolean(force);
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch: (type, eventObj = {}) => {
      for (const fn of listeners.get(type) || []) {
        fn(eventObj);
      }
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

function makeClosestTargetFromHtml(html, needle, extraContainer = null) {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const btnMatch = html.match(new RegExp(`<button\\b([^>]*${escaped}[^>]*)>`, "i"));
  const attrsStr = btnMatch ? btnMatch[1] : "";
  const attrMap = new Map();
  const dataset = {};
  for (const m of attrsStr.matchAll(/([a-zA-Z0-9_-]+)="([^"]*)"/g)) {
    attrMap.set(m[1], m[2]);
    if (m[1].startsWith("data-")) {
      const camel = m[1].slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      dataset[camel] = m[2];
    }
  }
  const classList = new Set((attrMap.get("class") || "").split(/\s+/).filter(Boolean));
  const node = { dataset, getAttribute: (k) => attrMap.get(k) ?? null };
  return {
    closest: (sel) => {
      if (extraContainer && sel === `#${extraContainer.id}`) return extraContainer;
      const parts = [...sel.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)];
      if (parts.length > 0 && parts.map((p) => p[0]).join("") === sel) {
        const allMatch = parts.every(([, key, expected]) => {
          const val = attrMap.get(key);
          if (val === undefined) return false;
          return expected === undefined || val === expected;
        });
        return allMatch ? node : null;
      }
      if (sel.startsWith(".") && classList.has(sel.slice(1))) return node;
      return null;
    },
  };
}

function withMockDom(elementsById) {
  const origGetById = document.getElementById;
  document.getElementById = (id) => elementsById[id] || null;
  return () => {
    document.getElementById = origGetById;
  };
}

describe("planes/opportunities", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    store.problemsState = { problems: [] };
    store.ideasState = { ideas: [] };
    store.discoveryState = { entries: [], backlog: [] };
    store.state = { operatingFocus: "", intents: [] };
    ui.problemsTypeFilter = "all";
    ui.problemsStatusFilter = "all";
    ui.problemsOriginFilter = "all";
    ui.problemsShowAddressed = false;
    ui.selectedProblemId = null;
    ui.searchQuery = "";
    registerOpportunitiesHooks({});
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    setBootState("BOOTING");
  });

  it("normalizeProblemItem preserves deduplicated linkedIntentIds and defaults missing to []", () => {
    const withIntents = normalizeProblemItem({
      id: "prob-1",
      title: "Build Latency",
      status: "Addressed",
      linkedIntentIds: ["int-1", " ", "int-1", "int-2"],
    });
    assert.deepEqual(withIntents.linkedIntentIds, ["int-1", "int-2"]);

    const withoutIntents = normalizeProblemItem({
      id: "prob-2",
      title: "Onboarding",
    });
    assert.deepEqual(withoutIntents.linkedIntentIds, []);
  });

  it("getFilteredProblems hides Addressed and Parked by default and respects Show Addressed, status filter, and search", () => {
    const allProblems = [
      normalizeProblemItem({ id: "p-val", title: "Validated issue", status: "Validated" }),
      normalizeProblemItem({ id: "p-new", title: "New issue", status: "New" }),
      normalizeProblemItem({
        id: "p-add",
        title: "Addressed cache issue",
        status: "Addressed",
        linkedIntentIds: ["int-99"],
      }),
      normalizeProblemItem({ id: "p-prk", title: "Parked cache issue", status: "Parked" }),
    ];

    // Default active queue: excludes Addressed and Parked
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-val", "p-new"]
    );

    // Show Addressed toggle reveals Addressed in Open Items view, still hides Parked
    ui.problemsShowAddressed = true;
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-val", "p-new", "p-add"]
    );

    // Explicit status filter shows Addressed or Parked regardless of ui.problemsShowAddressed
    ui.problemsShowAddressed = false;
    ui.problemsStatusFilter = "Addressed";
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-add"]
    );
    ui.problemsStatusFilter = "Parked";
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-prk"]
    );

    // Search query searches across all statuses (including Addressed & Parked)
    ui.problemsStatusFilter = "all";
    ui.searchQuery = "cache";
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-add", "p-prk"]
    );

    // Search also matches linkedIntentIds
    ui.searchQuery = "int-99";
    assert.deepEqual(
      getFilteredProblems(allProblems).map((p) => p.id),
      ["p-add"]
    );
  });

  it("Show Addressed (N) toggle updates count/aria-pressed and toggles with zero network writes", () => {
    store.problemsState = {
      problems: [
        normalizeProblemItem({ id: "p-1", title: "Open", status: "New" }),
        normalizeProblemItem({ id: "p-2", title: "Done 1", status: "Addressed", linkedIntentIds: ["int-1"] }),
        normalizeProblemItem({ id: "p-3", title: "Done 2", status: "Addressed", linkedIntentIds: ["int-2"] }),
      ],
    };

    const toggleBtn = createMockElement("btn-toggle-show-addressed");
    const listEl = createMockElement("opp-list");
    const inspectorEl = createMockElement("opp-inspector");
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not fetch on toggle");
    };

    const restore = withMockDom({
      "btn-toggle-show-addressed": toggleBtn,
      "opp-list": listEl,
      "opp-inspector": inspectorEl,
    });
    try {
      bindOpportunitiesEvents();
      renderOpportunities();
      assert.equal(toggleBtn.textContent, "Show Addressed (2)");
      assert.equal(toggleBtn.classList.contains("active"), false);
      assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
      assert.doesNotMatch(listEl.innerHTML, /data-opp-id="p-2"/);

      toggleBtn.dispatch("click");
      assert.equal(ui.problemsShowAddressed, true);
      assert.equal(toggleBtn.classList.contains("active"), true);
      assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
      assert.match(listEl.innerHTML, /data-opp-id="p-2"/);
      assert.equal(fetchCalls, 0);
    } finally {
      restore();
    }
  });

  it("renderOpportunities renders Re-open Problem, Linked Intents, and Lineage Timeline and handles clicks with zero writes", () => {
    store.discoveryState = {
      entries: [{ id: "disc-1", title: "Customer Call", date: "2026-12-01", persona: "Admin", summary: "Pain" }],
      backlog: [],
    };
    store.problemsState = {
      problems: [
        normalizeProblemItem({
          id: "prob-1",
          title: "Role Confusion",
          status: "Addressed",
          linkedDiscovery: [{ discoveryId: "disc-1", relation: "supports", note: "Repeated twice" }],
          linkedIntentIds: ["int-1", "int-missing"],
        }),
      ],
    };
    store.ideasState = {
      ideas: [{ id: "idea-1", title: "Role Matrix", status: "Promoted", problemIds: ["prob-1"], promotedIntentId: "int-1" }],
    };
    store.state = {
      operatingFocus: "",
      intents: [{ id: "int-1", title: "Ship Role Matrix", status: "in-progress", sourceIdeaId: "idea-1", problemIds: ["prob-1"] }],
    };
    ui.problemsShowAddressed = true;
    ui.selectedProblemId = "prob-1";

    const inspectorEl = createMockElement("opp-inspector");
    const listEl = createMockElement("opp-list");
    let openedIntent = null;
    let openedDiscovery = null;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not write");
    };

    registerOpportunitiesHooks({
      openIntentById: (id) => {
        openedIntent = id;
      },
      openDiscoveryById: (id) => {
        openedDiscovery = id;
      },
    });

    const restore = withMockDom({
      "opp-inspector": inspectorEl,
      "opp-list": listEl,
    });
    try {
      bindOpportunitiesEvents();
      renderOpportunities();

      assert.match(inspectorEl.innerHTML, /data-reopen-opp="prob-1"/);
      assert.match(inspectorEl.innerHTML, /Re-open Problem/);
      assert.match(inspectorEl.innerHTML, /Linked Intents/);
      assert.match(inspectorEl.innerHTML, /data-open-intent-id="int-1"/);
      assert.match(inspectorEl.innerHTML, /Ship Role Matrix ↗/);
      assert.match(inspectorEl.innerHTML, /data-open-intent-id="int-missing"/);
      assert.match(inspectorEl.innerHTML, /id="opp-inspector-lineage"/);
      assert.match(inspectorEl.innerHTML, /Customer Call/);

      // Click Linked Intent button
      inspectorEl.dispatch("click", {
        target: {
          closest: (sel) => (sel === "[data-open-intent-id]" ? { dataset: { openIntentId: "int-1" } } : null),
        },
      });
      assert.equal(openedIntent, "int-1");

      // Click lineage node inside #opp-inspector-lineage
      const lineageContainer = { id: "opp-inspector-lineage" };
      const lineageSlice = inspectorEl.innerHTML.slice(inspectorEl.innerHTML.indexOf('id="opp-inspector-lineage"'));
      inspectorEl.dispatch("click", {
        target: makeClosestTargetFromHtml(lineageSlice, "disc-1", lineageContainer),
      });
      assert.equal(openedDiscovery, "disc-1");
      assert.equal(fetchCalls, 0);
    } finally {
      restore();
    }
  });

  it("reopenProblem patches status to Validated, preserves linkedIntentIds, and handles 409 Conflict cleanly", async () => {
    setBootState("READY");
    store.problemsState = {
      problems: [
        normalizeProblemItem({
          id: "prob-reopen",
          title: "Invite friction",
          status: "Addressed",
          linkedIntentIds: ["int-1"],
          updatedAt: "t-old",
        }),
      ],
    };

    let patchBody = null;
    globalThis.fetch = async (_url, opts = {}) => {
      patchBody = JSON.parse(String(opts.body || "{}"));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "prob-reopen",
          title: "Invite friction",
          status: "Validated",
          linkedIntentIds: ["int-1"],
          updatedAt: "t-new",
        }),
      };
    };

    const updated = await reopenProblem("prob-reopen");
    assert.ok(updated);
    assert.deepEqual(patchBody, { status: "Validated", expectedUpdatedAt: "t-old" });
    assert.equal(store.problemsState.problems[0].status, "Validated");
    assert.deepEqual(store.problemsState.problems[0].linkedIntentIds, ["int-1"]);
    assert.equal(store.problemsState.problems[0].updatedAt, "t-new");

    // Now simulate 409 Conflict on a second reopen attempt
    store.problemsState.problems[0].status = "Addressed";
    globalThis.fetch = async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        error: "Stale updatedAt",
        code: "CONFLICT",
        currentUpdatedAt: "t-newer",
      }),
    });

    const failed = await reopenProblem("prob-reopen");
    assert.equal(failed, null);
    assert.equal(store.problemsState.problems[0].status, "Addressed");
    assert.equal(store.problemsState.problems[0].updatedAt, "t-new");
  });

  it("openProblemById reveals Addressed and Parked historical problems with zero HTTP writes", () => {
    store.problemsState = {
      problems: [
        normalizeProblemItem({ id: "p-add", title: "Addressed", status: "Addressed" }),
        normalizeProblemItem({ id: "p-prk", title: "Parked", status: "Parked" }),
      ],
    };
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not write on historical read");
    };

    ui.problemsTypeFilter = "Opportunity";
    ui.problemsOriginFilter = "Internal Stakeholder";
    openProblemById("p-add");
    assert.equal(ui.problemsTypeFilter, "all");
    assert.equal(ui.problemsOriginFilter, "all");
    assert.equal(ui.problemsStatusFilter, "all");
    assert.equal(ui.problemsShowAddressed, true);
    assert.equal(ui.selectedProblemId, "p-add");

    ui.problemsShowAddressed = false;
    ui.searchQuery = "stale-filter";
    const searchEl = createMockElement("intent-search", { value: "stale-filter" });
    const restore = withMockDom({ "intent-search": searchEl });
    try {
      openProblemById("p-prk");
      assert.equal(ui.problemsStatusFilter, "Parked");
      assert.equal(ui.selectedProblemId, "p-prk");
      assert.equal(ui.searchQuery, "");
      assert.equal(searchEl.value, "");
      assert.equal(fetchCalls, 0);
    } finally {
      restore();
    }
  });

  it("getLinkedIdeasForProblem returns ideas referencing the problem ID", () => {
    const linked = getLinkedIdeasForProblem("prob-1", [
      { id: "i1", problemIds: ["prob-1"] },
      { id: "i2", problemIds: ["prob-2"] },
    ]);
    assert.deepEqual(
      linked.map((i) => i.id),
      ["i1"]
    );
  });

  it("buildGeminiOpportunitiesPrompt formats filtered items, discovery evidence, and empty state", () => {
    const prompt = buildGeminiOpportunitiesPrompt(
      [
        normalizeProblemItem({
          id: "prob-42",
          title: "Slow export",
          summary: "<p>CSV export times out for large tables</p>",
          type: "Problem",
          origin: "Customer Discovery",
          source: "Enterprise Q4",
          status: "Validated",
          tags: ["export", "perf"],
          linkedDiscovery: [{ discoveryId: "disc-9", relation: "supports", note: "12s wait" }],
        }),
      ],
      {
        typeFilter: "Problem",
        statusFilter: "Validated",
        originFilter: "Customer Discovery",
        search: "export",
        discoveryEntries: [
          { id: "disc-9", title: "Acme Call", date: "2026-12-01", persona: "PM" },
        ],
      }
    );
    assert.match(prompt, /Active View Filters: Type: Problem \| Status: Validated \| Origin: Customer Discovery \| Search: "export"/);
    assert.match(prompt, /Visible Problems & Opportunities \(1\):/);
    assert.match(prompt, /1\. \*\*Slow export\*\* \(`prob-42`\) — Problem · Validated · Customer Discovery/);
    assert.match(prompt, /Source: Enterprise Q4/);
    assert.match(prompt, /Summary: CSV export times out for large tables/);
    assert.match(prompt, /Tags: #export, #perf/);
    assert.match(prompt, /\[supports\] Acme Call \(2026-12-01, PM\) \[Note: 12s wait\]/);

    const emptyPrompt = buildGeminiOpportunitiesPrompt([], {});
    assert.match(emptyPrompt, /All open Problems & Opportunities/);
    assert.match(emptyPrompt, /\(No matching problems or opportunities currently visible\.\)/);
  });
});
