import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  searchLinkableProblems,
  normalizeIdeaItem,
  startIdeaFromProblem,
  buildGeminiIdeasPrompt,
  getFilteredIdeas,
  promoteIdeaToIntent,
  openIdeaById,
  renderIdeas,
  renderIdeaDetail,
  syncIdeasHistoryToggle,
  bindIdeasEvents,
  registerIdeasHooks,
} from "../../cockpit-app/src/planes/ideas.js";
import { getLinkedIdeasForProblem } from "../../cockpit-app/src/planes/opportunities.js";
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
    readOnly: false,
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

function withMockDom(elementsById, selectorAllMap = {}) {
  const origGetById = document.getElementById;
  const origQueryAll = document.querySelectorAll;
  const origAddEventListener = document.addEventListener;
  document.getElementById = (id) => elementsById[id] || null;
  document.querySelectorAll = (sel) => selectorAllMap[sel] || [];
  document.addEventListener = () => {};
  return () => {
    document.getElementById = origGetById;
    document.querySelectorAll = origQueryAll;
    document.addEventListener = origAddEventListener;
  };
}

describe("planes/ideas", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    store.ideasState = { ideas: [] };
    store.problemsState = { problems: [] };
    store.discoveryState = { entries: [], backlog: [] };
    store.state = { operatingFocus: "", intents: [] };
    store.profileState = { name: "", sprintEndDate: "", team: "" };
    ui.ideasStatusFilter = "all";
    ui.ideasShowPromoted = false;
    ui.selectedIdeaId = null;
    ui.searchQuery = "";
    registerIdeasHooks({});
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    setBootState("BOOTING");
  });

  it("searchLinkableProblems filters out linked IDs and matches by title, type, status, or tags", () => {
    const problems = [
      { id: "prob-1", title: "Build Latency", type: "Problem", status: "Validated", tags: ["ci"] },
      { id: "prob-2", title: "Onboarding Friction", type: "Opportunity", status: "New", tags: ["ux"] },
      { id: "prob-3", title: "Sprint Scope Drift", type: "Problem", status: "New", tags: ["planning"] },
    ];

    const allUnlinked = searchLinkableProblems(problems, "", ["prob-1"]);
    assert.deepEqual(
      allUnlinked.map((p) => p.id),
      ["prob-2", "prob-3"]
    );

    const byTitle = searchLinkableProblems(problems, "onboarding", ["prob-1"]);
    assert.deepEqual(
      byTitle.map((p) => p.id),
      ["prob-2"]
    );

    const byTag = searchLinkableProblems(problems, "planning", []);
    assert.deepEqual(
      byTag.map((p) => p.id),
      ["prob-3"]
    );
  });

  it("normalizeIdeaItem preserves problemIds, tags, promotedIntentId, and promotedAt cleanly", () => {
    const idea = normalizeIdeaItem({
      id: "idea-1",
      title: "  Faster incremental builds ",
      description: " Cache layers ",
      status: "Promoted",
      problemIds: ["prob-1", " ", "prob-1"],
      tags: ["perf", "ci"],
      promotedIntentId: "int-9",
      promotedAt: "2026-12-05T10:00:00.000Z",
    });
    assert.equal(idea.title, "Faster incremental builds");
    assert.equal(idea.description, "Cache layers");
    assert.equal(idea.status, "Promoted");
    assert.deepEqual(idea.problemIds, ["prob-1"]);
    assert.deepEqual(idea.tags, ["perf", "ci"]);
    assert.equal(idea.promotedIntentId, "int-9");
    assert.equal(idea.promotedAt, "2026-12-05T10:00:00.000Z");
  });

  it("startIdeaFromProblem creates a linked idea, selects it, and resets status filter", async () => {
    ui.ideasStatusFilter = "Promoted";
    setBootState("READY");
    globalThis.fetch = async (_url, opts = {}) => ({
      ok: true,
      status: 201,
      json: async () => ({ ...JSON.parse(String(opts.body || "{}")), updatedAt: "t1" }),
    });
    const created = await startIdeaFromProblem({ id: "prob-42", title: "Slow CI" });
    assert.ok(created);
    assert.equal(created.title, "Solution: Slow CI");
    assert.deepEqual(created.problemIds, ["prob-42"]);
    assert.equal(ui.selectedIdeaId, created.id);
    assert.equal(ui.ideasStatusFilter, "all");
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

  it("getFilteredIdeas hides Promoted, Archived, and Killed by default and respects Show Promoted, status pills, and search", () => {
    store.ideasState = {
      ideas: [
        { id: "i-new", title: "New bet", description: "", status: "New", problemIds: [], tags: [] },
        { id: "i-exp", title: "Exploring bet", description: "", status: "Exploring", problemIds: [], tags: [] },
        { id: "i-rdy", title: "Ready bet", description: "", status: "Ready", problemIds: [], tags: [] },
        { id: "i-pro", title: "Promoted cache", description: "", status: "Promoted", problemIds: [], tags: [], promotedIntentId: "int-1" },
        { id: "i-arc", title: "Archived cache", description: "", status: "Archived", problemIds: [], tags: [] },
        { id: "i-kil", title: "Killed cache", description: "", status: "Killed", problemIds: [], tags: [] },
      ],
    };

    // Default active queue: excludes Promoted, Archived, Killed
    assert.deepEqual(
      getFilteredIdeas().map((i) => i.id),
      ["i-new", "i-exp", "i-rdy"]
    );

    // Show Promoted toggle reveals Promoted in default All view, still hides Archived & Killed
    ui.ideasShowPromoted = true;
    assert.deepEqual(
      getFilteredIdeas().map((i) => i.id),
      ["i-new", "i-exp", "i-rdy", "i-pro"]
    );

    // Explicit status pill shows Promoted or Archived regardless of ui.ideasShowPromoted
    ui.ideasShowPromoted = false;
    ui.ideasStatusFilter = "Promoted";
    assert.deepEqual(
      getFilteredIdeas().map((i) => i.id),
      ["i-pro"]
    );
    ui.ideasStatusFilter = "Archived";
    assert.deepEqual(
      getFilteredIdeas().map((i) => i.id),
      ["i-arc"]
    );

    // Search query searches across all statuses including Promoted, Archived, Killed
    ui.ideasStatusFilter = "all";
    ui.searchQuery = "cache";
    assert.deepEqual(
      getFilteredIdeas().map((i) => i.id),
      ["i-pro", "i-arc", "i-kil"]
    );
  });

  it("Show Promoted (N) toggle updates count/aria-pressed and toggles with zero network writes", () => {
    store.ideasState = {
      ideas: [
        { id: "i-1", title: "One", status: "New", problemIds: [], tags: [] },
        { id: "i-2", title: "Two", status: "Promoted", promotedIntentId: "int-1", problemIds: [], tags: [] },
        { id: "i-3", title: "Three", status: "Promoted", promotedIntentId: "int-2", problemIds: [], tags: [] },
      ],
    };

    const toggleBtn = createMockElement("btn-toggle-show-promoted");
    const listEl = createMockElement("ideas-list");
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not fetch on toggle");
    };

    const restore = withMockDom({
      "btn-toggle-show-promoted": toggleBtn,
      "ideas-list": listEl,
    });
    try {
      bindIdeasEvents();
      syncIdeasHistoryToggle();
      assert.equal(toggleBtn.textContent, "Show Promoted (2)");
      assert.equal(toggleBtn.classList.contains("active"), false);
      assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");

      toggleBtn.dispatch("click");
      assert.equal(ui.ideasShowPromoted, true);
      assert.equal(toggleBtn.classList.contains("active"), true);
      assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
      assert.match(listEl.innerHTML, /data-open-intent-id="int-1"/);
      assert.match(listEl.innerHTML, /→ Promoted to Intent/);
      assert.equal(fetchCalls, 0);
    } finally {
      restore();
    }
  });

  it("promoteIdeaToIntent promotes an idea with 0 linked problems atomically", async () => {
    setBootState("READY");
    store.profileState = { name: "PM", sprintEndDate: "", team: "Activation" };
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({
          id: "idea-0",
          title: "Role preview matrix",
          description: "Compare role caps before invite",
          status: "Ready",
          problemIds: [],
          updatedAt: "t-idea-1",
        }),
      ],
    };

    let capturedBody = null;
    let capturedUrl = "";
    globalThis.fetch = async (url, opts = {}) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(opts.body || "{}"));
      return {
        ok: true,
        status: 201,
        json: async () => ({
          intent: {
            id: "int-100",
            title: capturedBody.intent.title,
            why: capturedBody.intent.why,
            team: capturedBody.intent.team,
            status: "not-started",
            sourceIdeaId: "idea-0",
            problemIds: [],
            createdAt: "t-new",
            updatedAt: "t-new",
          },
          idea: {
            id: "idea-0",
            title: "Role preview matrix",
            description: "Compare role caps before invite",
            status: "Promoted",
            problemIds: [],
            promotedIntentId: "int-100",
            promotedAt: "t-new",
            updatedAt: "t-new",
          },
          updatedProblems: [],
          missingProblemIds: [],
        }),
      };
    };

    let hookResult = null;
    registerIdeasHooks({
      onIdeaPromoted: (res) => {
        hookResult = res;
      },
    });

    const res = await promoteIdeaToIntent("idea-0");
    assert.ok(res);
    assert.match(capturedUrl, /api\/commands\/promote-idea$/);
    assert.deepEqual(capturedBody, {
      ideaId: "idea-0",
      expectedIdeaUpdatedAt: "t-idea-1",
      expectedProblemUpdatedAt: {},
      intent: {
        title: "Role preview matrix",
        why: "Compare role caps before invite",
        team: "Activation",
        status: "not-started",
      },
    });
    assert.equal(store.ideasState.ideas[0].status, "Promoted");
    assert.equal(store.ideasState.ideas[0].promotedIntentId, "int-100");
    assert.equal(store.ideasState.ideas[0].promotedAt, "t-new");
    assert.equal(store.state.intents.length, 1);
    assert.equal(store.state.intents[0].id, "int-100");
    assert.equal(hookResult?.intent?.id, "int-100");
  });

  it("promoteIdeaToIntent promotes with 1+ linked problems, handles dangling IDs, and preserves unknown problem fields", async () => {
    setBootState("READY");
    store.problemsState = {
      problems: [
        {
          id: "prob-1",
          title: "Invite confusion",
          status: "Validated",
          updatedAt: "t-prob-1",
          externalJiraKey: "ACT-42",
        },
      ],
    };
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({
          id: "idea-1",
          title: "Role matrix",
          description: "Side by side",
          status: "Ready",
          problemIds: ["prob-1", "prob-missing"],
          updatedAt: "t-idea-1",
        }),
      ],
    };

    let capturedBody = null;
    globalThis.fetch = async (_url, opts = {}) => {
      capturedBody = JSON.parse(String(opts.body || "{}"));
      return {
        ok: true,
        status: 201,
        json: async () => ({
          intent: {
            id: "int-200",
            title: "Role matrix",
            sourceIdeaId: "idea-1",
            problemIds: ["prob-1", "prob-missing"],
            updatedAt: "t-2",
          },
          idea: {
            id: "idea-1",
            title: "Role matrix",
            status: "Promoted",
            problemIds: ["prob-1", "prob-missing"],
            promotedIntentId: "int-200",
            promotedAt: "t-2",
            updatedAt: "t-2",
          },
          updatedProblems: [
            {
              id: "prob-1",
              title: "Invite confusion",
              status: "Addressed",
              linkedIntentIds: ["int-200"],
              updatedAt: "t-2",
              externalJiraKey: "ACT-42",
            },
          ],
          missingProblemIds: ["prob-missing"],
        }),
      };
    };

    const res = await promoteIdeaToIntent("idea-1");
    assert.ok(res);
    assert.deepEqual(capturedBody.expectedProblemUpdatedAt, { "prob-1": "t-prob-1" });
    assert.equal(store.problemsState.problems[0].status, "Addressed");
    assert.deepEqual(store.problemsState.problems[0].linkedIntentIds, ["int-200"]);
    assert.equal(store.problemsState.problems[0].externalJiraKey, "ACT-42");
    assert.deepEqual(res.missingProblemIds, ["prob-missing"]);
  });

  it("promoteIdeaToIntent folds pending unsaved title/desc without firing a racing PATCH", async () => {
    setBootState("READY");
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({
          id: "idea-dirty",
          title: "Old title",
          description: "Old desc",
          status: "Ready",
          updatedAt: "t-1",
        }),
      ],
    };

    const titleEl = createMockElement("idea-detail-title", { value: "Old title" });
    const descEl = createMockElement("idea-detail-desc", { value: "Old desc" });
    const saveStateEl = createMockElement("idea-detail-save-state");

    const calls = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url: String(url), method: opts.method, body: JSON.parse(String(opts.body || "{}")) });
      return {
        ok: true,
        status: 201,
        json: async () => ({
          intent: { id: "int-300", title: "Edited title", why: "Edited desc", updatedAt: "t-2" },
          idea: { id: "idea-dirty", title: "Edited title", description: "Edited desc", status: "Promoted", promotedIntentId: "int-300", promotedAt: "t-2", updatedAt: "t-2" },
          updatedProblems: [],
          missingProblemIds: [],
        }),
      };
    };

    const restore = withMockDom({
      "idea-detail-title": titleEl,
      "idea-detail-desc": descEl,
      "idea-detail-save-state": saveStateEl,
    });
    try {
      ui.selectedIdeaId = "idea-dirty";
      bindIdeasEvents();
      titleEl.value = "Edited title";
      descEl.innerHTML = "Edited desc";
      titleEl.dispatch("input");

      const res = await promoteIdeaToIntent("idea-dirty");
      assert.ok(res);
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /api\/commands\/promote-idea$/);
      assert.equal(calls[0].body.intent.title, "Edited title");
      assert.equal(calls[0].body.intent.why, "Edited desc");
    } finally {
      restore();
    }
  });

  it("promoteIdeaToIntent leaves stores clean on 409 Conflict / ALREADY_PROMOTED", async () => {
    setBootState("READY");
    store.problemsState = {
      problems: [{ id: "prob-1", title: "Slow CI", status: "Validated", updatedAt: "t-p1" }],
    };
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({
          id: "idea-conflict",
          title: "Cache CI",
          status: "Ready",
          problemIds: ["prob-1"],
          updatedAt: "t-i1",
        }),
      ],
    };

    const saveStateEl = createMockElement("idea-detail-save-state");
    globalThis.fetch = async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        error: "Idea was already promoted",
        code: "ALREADY_PROMOTED",
        currentUpdatedAt: "t-i2",
      }),
    });

    const restore = withMockDom({ "idea-detail-save-state": saveStateEl });
    try {
      const res = await promoteIdeaToIntent("idea-conflict");
      assert.equal(res, null);
      assert.equal(store.ideasState.ideas[0].status, "Ready");
      assert.equal(store.ideasState.ideas[0].promotedIntentId, "");
      assert.equal(store.state.intents.length, 0);
      assert.equal(store.problemsState.problems[0].status, "Validated");
      assert.equal(saveStateEl.textContent, "Already promoted");
    } finally {
      restore();
    }
  });

  it("openIdeaById opens Promoted and Archived historical ideas with zero HTTP writes", () => {
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({ id: "i-pro", title: "Promoted", status: "Promoted", promotedIntentId: "int-1" }),
        normalizeIdeaItem({ id: "i-arc", title: "Archived", status: "Archived" }),
      ],
    };
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not write on historical read");
    };

    openIdeaById("i-pro");
    assert.equal(ui.selectedIdeaId, "i-pro");
    assert.equal(ui.ideasStatusFilter, "all");
    assert.equal(ui.ideasShowPromoted, true);

    ui.ideasShowPromoted = false;
    openIdeaById("i-arc");
    assert.equal(ui.selectedIdeaId, "i-arc");
    assert.equal(ui.ideasStatusFilter, "Archived");
    assert.equal(fetchCalls, 0);
  });

  it("renderIdeaDetail renders lineage timeline & promoted badge and delegates clicks without writes", () => {
    store.discoveryState = {
      entries: [{ id: "disc-1", title: "Eng Interview", date: "2026-12-01", persona: "Eng", summary: "Slow" }],
      backlog: [],
    };
    store.problemsState = {
      problems: [
        {
          id: "prob-1",
          title: "Build Latency",
          status: "Addressed",
          linkedDiscovery: [{ discoveryId: "disc-1", relation: "supports", note: "" }],
          linkedIntentIds: ["int-1"],
        },
      ],
    };
    store.ideasState = {
      ideas: [
        normalizeIdeaItem({
          id: "idea-1",
          title: "Incremental Cache",
          status: "Promoted",
          problemIds: ["prob-1"],
          promotedIntentId: "int-1",
        }),
      ],
    };
    store.state = {
      operatingFocus: "",
      intents: [{ id: "int-1", title: "Ship Remote Cache", status: "in-progress", sourceIdeaId: "idea-1", problemIds: ["prob-1"] }],
    };
    ui.selectedIdeaId = "idea-1";

    const emptyEl = createMockElement("ideas-detail-empty");
    const contentEl = createMockElement("ideas-detail-content");
    const promoteWrap = createMockElement("idea-detail-promote-wrap");
    const titleEl = createMockElement("idea-detail-title", { focus: () => {}, select: () => {} });
    const descEl = createMockElement("idea-detail-desc");
    const lineageEl = createMockElement("idea-detail-lineage");
    const detailPanel = createMockElement("ideas-detail-panel");

    let openedIntent = null;
    let openedProblem = null;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not fetch");
    };

    registerIdeasHooks({
      openIntentById: (id) => {
        openedIntent = id;
      },
      openProblemById: (id) => {
        openedProblem = id;
      },
    });

    const restore = withMockDom({
      "ideas-detail-empty": emptyEl,
      "ideas-detail-content": contentEl,
      "idea-detail-promote-wrap": promoteWrap,
      "idea-detail-title": titleEl,
      "idea-detail-desc": descEl,
      "idea-detail-lineage": lineageEl,
      "ideas-detail-panel": detailPanel,
    });
    try {
      bindIdeasEvents();
      renderIdeaDetail();

      assert.equal(titleEl.readOnly, true);
      assert.equal(descEl.contentEditable, "false");
      assert.match(promoteWrap.innerHTML, /data-open-intent-id="int-1"/);
      assert.match(promoteWrap.innerHTML, /→ Promoted to Intent/);
      assert.ok(lineageEl.innerHTML.length > 0);
      assert.match(lineageEl.innerHTML, /Build Latency/);

      // Click promoted badge in detail panel
      detailPanel.dispatch("click", {
        target: {
          closest: (sel) => (sel === "[data-open-intent-id]" ? { dataset: { openIntentId: "int-1" } } : null),
        },
      });
      assert.equal(openedIntent, "int-1");

      // Click lineage node inside #idea-detail-lineage
      detailPanel.dispatch("click", {
        target: makeClosestTargetFromHtml(lineageEl.innerHTML, "prob-1", lineageEl),
      });
      assert.equal(openedProblem, "prob-1");
      assert.equal(fetchCalls, 0);
    } finally {
      restore();
    }
  });

  it("startIdeaFromProblem and openIdeaById clear stale searchQuery so target Idea is visible", async () => {
    setBootState("READY");
    store.ideasState = { ideas: [] };
    ui.searchQuery = "joe";

    const listEl = createMockElement("ideas-list");
    const emptyEl = createMockElement("ideas-detail-empty");
    const contentEl = createMockElement("ideas-detail-content");
    const titleEl = createMockElement("idea-detail-title");
    titleEl.focus = () => {};
    titleEl.select = () => {};
    const searchEl = createMockElement("intent-search", { value: "joe" });

    globalThis.fetch = async (url, opts = {}) => {
      const body = JSON.parse(String(opts.body || "{}"));
      return {
        ok: true,
        status: 201,
        json: async () => ({
          ...body,
          createdAt: "2026-12-11T12:00:00Z",
          updatedAt: "2026-12-11T12:00:00Z",
        }),
      };
    };

    const restore = withMockDom({
      "ideas-list": listEl,
      "ideas-detail-empty": emptyEl,
      "ideas-detail-content": contentEl,
      "idea-detail-title": titleEl,
      "intent-search": searchEl,
    });
    try {
      const created = await startIdeaFromProblem({ id: "opp-1", title: "Bulk CSV Export" });
      assert.ok(created);
      assert.equal(ui.searchQuery, "");
      assert.equal(searchEl.value, "");
      assert.equal(ui.selectedIdeaId, created.id);
      assert.match(listEl.innerHTML, /Solution: Bulk CSV Export/);
      assert.equal(titleEl.value, "Solution: Bulk CSV Export");

      ui.searchQuery = "unrelated";
      searchEl.value = "unrelated";
      openIdeaById(created.id);
      assert.equal(ui.searchQuery, "");
      assert.equal(searchEl.value, "");
      assert.match(listEl.innerHTML, /Solution: Bulk CSV Export/);
    } finally {
      restore();
    }
  });
});
