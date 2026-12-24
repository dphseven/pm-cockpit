import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BACKLOG_STATUSES,
  normalizeDiscoveryState,
  getFilteredBacklogItems,
  getLinkedProblemsAndIdeasForDiscovery,
  computeDiscoveryMetrics,
  buildGeminiStreamPrompt,
  buildGeminiEntryPrompt,
  openDiscoveryModal,
  openBacklogModal,
  openDiscoveryFromNote,
  registerDiscoveryHooks,
} from "../../cockpit-app/src/planes/discovery.js";
import { store } from "../../cockpit-app/src/core/state.js";

describe("planes/discovery", () => {
  it("normalizeDiscoveryState provides clean defaults and normalizes entries and backlog", () => {
    const state = normalizeDiscoveryState({
      entries: [
        {
          id: "d1",
          title: "Sprint scope drift",
          date: "2026-12-03",
          persona: "PM",
          type: "Interview",
          summary: "Takes 30m/week",
          linkedProblems: "Scope Drift, Manual Sync",
          tags: ["q4", "workflow"],
        },
      ],
      backlog: [
        {
          id: "b1",
          title: "Alex Rivera",
          persona: "Engineer",
          type: "Viability/Test",
          status: "Scheduled",
          scheduledDate: "2026-12-08",
        },
      ],
    });

    assert.equal("weeklyTarget" in state, false);
    assert.equal("quarterlyTarget" in state, false);
    assert.equal(state.entries.length, 1);
    assert.deepEqual(state.entries[0].linkedProblems, ["Scope Drift", "Manual Sync"]);
    assert.deepEqual(state.entries[0].tags, ["q4", "workflow"]);
    assert.equal(state.backlog.length, 1);
    assert.equal(state.backlog[0].status, "Scheduled");
  });

  it("supports PM attachment, aligned backlog statuses, and Upcoming status filtering", () => {
    assert.deepEqual(BACKLOG_STATUSES, [
      "New",
      "Needs Scheduling",
      "Scheduled",
      "Notes Captured",
      "Analyzed",
      "Deferred",
      "Canceled",
      "Declined",
    ]);

    const state = normalizeDiscoveryState({
      entries: [
        { id: "d1", title: "Interview summary", pm: "  Sarah Chen  " },
      ],
      backlog: [
        { id: "b1", title: "Alex", status: "Needs Scheduling", pm: "Sarah Chen" },
        { id: "b2", title: "Blake", status: "Scheduled", pm: "Jordan Lee" },
        { id: "b3", title: "Casey", status: "Analyzed" },
        { id: "b4", title: "Devon", status: "Canceled" },
        { id: "b5", title: "Eli", status: "Declined" },
        { id: "b6", title: "Fran", status: "Deferred" },
        { id: "b7", title: "Gale", status: "Notes Captured" },
        { id: "b8", title: "Harper", status: "New" },
      ],
    });

    assert.equal(state.entries[0].pm, "Sarah Chen");
    assert.equal(state.backlog[0].pm, "Sarah Chen");
    assert.equal(state.backlog[3].status, "Canceled");
    assert.equal(state.backlog[4].status, "Declined");
    assert.equal(state.backlog[5].status, "Deferred");

    const active = getFilteredBacklogItems(state.backlog, "active");
    assert.deepEqual(active.map((b) => b.id), ["b1", "b2", "b7", "b8"]);

    const activeWithPending = getFilteredBacklogItems(state.backlog, "active", new Set(["b4"]));
    assert.deepEqual(activeWithPending.map((b) => b.id), ["b1", "b2", "b4", "b7", "b8"]);

    const all = getFilteredBacklogItems(state.backlog, "all");
    assert.equal(all.length, 8);

    const deferred = getFilteredBacklogItems(state.backlog, "Deferred");
    assert.deepEqual(deferred.map((b) => b.id), ["b6"]);

    const byPm = getFilteredBacklogItems(state.backlog, "active", new Set(), "Sarah Chen");
    assert.deepEqual(byPm.map((b) => b.id), ["b1"]);

    const unassigned = getFilteredBacklogItems(state.backlog, "all", new Set(), "__unassigned__");
    assert.deepEqual(unassigned.map((b) => b.id), ["b3", "b4", "b5", "b6", "b7", "b8"]);
  });

  it("maps legacy backlog statuses on read and defaults unknown values to New", () => {
    const state = normalizeDiscoveryState({
      backlog: [
        { id: "l1", title: "Old reached out", status: "Reached Out", statusNotes: "  Pinged on Slack  " },
        { id: "l2", title: "Old scheduled", status: "Scheduled" },
        { id: "l3", title: "Old completed", status: "Completed" },
        { id: "l4", title: "Old cancelled", status: "Cancelled" },
        { id: "l5", title: "Unknown", status: "Mystery" },
        { id: "l6", title: "Missing" },
      ],
    });

    assert.deepEqual(
      state.backlog.map((b) => b.status),
      ["Needs Scheduling", "Scheduled", "Analyzed", "Canceled", "New", "New"]
    );
    assert.equal(state.backlog[0].statusNotes, "Pinged on Slack");
    assert.equal(state.backlog[1].statusNotes, "");
  });

  it("computeDiscoveryMetrics calculates Mon-Sun weekly cadence and quarterly total", () => {
    // Ref date: Saturday 2026-12-05 -> week is Mon 2026-11-30 .. Sun 2026-12-06, Q4 2026
    const ref = new Date(2026, 11, 5);
    const entries = [
      { date: "2026-12-01" }, // in week & Q4
      { date: "2026-12-05" }, // in week & Q4
      { date: "2026-10-15" }, // outside week, in Q4
      { date: "2026-08-10" }, // Q3
    ];

    const metrics = computeDiscoveryMetrics(entries, 2, 25, ref);
    assert.equal(metrics.weeklyCount, 2);
    assert.equal(metrics.weeklyTarget, 2);
    assert.equal(metrics.weeklyMet, true);
    assert.equal(metrics.quarterLabel, "Q4 2026");
    assert.equal(metrics.quarterCount, 3);
    assert.equal(metrics.quarterlyTarget, 25);
    assert.equal(metrics.quarterlyMet, false);
    assert.equal(metrics.totalCount, 4);
  });

  it("buildGeminiStreamPrompt and buildGeminiEntryPrompt include filters, takeaways, and raw notes", () => {
    const entry = {
      id: "d1",
      title: "Onboarding friction",
      date: "2026-12-04",
      persona: "Business Analyst",
      type: "Support",
      summary: "Users miss template step",
      rawNotes: "Ticket #402: couldn't find import button",
      linkedProblems: ["Onboarding Friction"],
      tags: ["onboarding"],
    };

    const streamPrompt = buildGeminiStreamPrompt([entry], {
      persona: "Business Analyst",
      type: "all",
      problem: "Onboarding Friction",
    });
    assert.match(streamPrompt, /Persona: Business Analyst/);
    assert.match(streamPrompt, /Problem\/Opportunity: Onboarding Friction/);
    assert.match(streamPrompt, /Onboarding friction/);
    assert.match(streamPrompt, /Users miss template step/);

    const detailPrompt = buildGeminiEntryPrompt(entry);
    assert.match(detailPrompt, /Title: Onboarding friction/);
    assert.match(detailPrompt, /Ticket #402: couldn't find import button/);
  });

  it("getLinkedProblemsAndIdeasForDiscovery resolves problems (both directions) and linked ideas", () => {
    const entry = { id: "disc-1", linkedProblems: ["Build Latency", "Ad-hoc Tag"] };
    const problems = [
      {
        id: "prob-1",
        title: "Build Latency",
        type: "Problem",
        status: "Validated",
        linkedDiscovery: [{ discoveryId: "disc-1", relation: "supports", note: "18m CI" }],
      },
      {
        id: "prob-2",
        title: "Deploy Risk",
        type: "Opportunity",
        status: "New",
        linkedDiscovery: [{ discoveryId: "disc-1", relation: "contradicts", note: "Rare" }],
      },
    ];
    const ideas = [
      { id: "idea-1", title: "Module Cache", problemIds: ["prob-1"] },
      { id: "idea-2", title: "Canary Rollout", problemIds: ["prob-2"] },
      { id: "idea-3", title: "Unrelated Idea", problemIds: ["prob-99"] },
    ];

    const res = getLinkedProblemsAndIdeasForDiscovery(entry, problems, ideas);
    assert.deepEqual(
      res.matchedProblems.map((m) => m.problem.id),
      ["prob-1", "prob-2"]
    );
    assert.deepEqual(res.unmatchedProblemTags, ["Ad-hoc Tag"]);
    assert.deepEqual(
      res.linkedIdeas.map((i) => i.id),
      ["idea-1", "idea-2"]
    );
  });

  it("openDiscoveryModal, openBacklogModal, and openDiscoveryFromNote default PM from profileState.name when blank without overwriting historical edits", () => {
    const prevProfile = store.profileState;
    const prevDiscovery = store.discoveryState;
    const origGetById = document.getElementById;

    const createInput = () => ({ value: "", innerHTML: "", textContent: "", focus: () => {}, classList: { add: () => {}, remove: () => {} } });
    const mockEls = {
      "discovery-form-pm": createInput(),
      "backlog-form-pm": createInput(),
    };
    document.getElementById = (id) => mockEls[id] || null;

    try {
      store.profileState = { name: "Alex Morgan", sprintEndDate: "", team: "Core" };
      store.discoveryState = {
        entries: [],
        backlog: [
          { id: "b-empty", title: "Session A", topic: "Onboarding", persona: "PM", type: "Interview", pm: "", noteId: "note-a", linkedProblems: [] },
          { id: "b-set", title: "Session B", topic: "Search", persona: "Engineer", type: "Interview", pm: "Sam Lee", noteId: "note-b", linkedProblems: [] },
        ],
      };
      registerDiscoveryHooks({ switchToDiscovery: () => {} });

      // 1. Brand-new Log Discovery modal defaults PM to profileState.name
      openDiscoveryModal(null);
      assert.equal(mockEls["discovery-form-pm"].value, "Alex Morgan");

      // 2. Prefill from backlog with blank pm falls back to profileState.name
      openDiscoveryModal({ title: "From Backlog", pm: "" });
      assert.equal(mockEls["discovery-form-pm"].value, "Alex Morgan");

      // 3. Prefill with explicit pm preserves it
      openDiscoveryModal({ title: "From Backlog", pm: "Jordan Lee" });
      assert.equal(mockEls["discovery-form-pm"].value, "Jordan Lee");

      // 4. Editing existing discovery entry with blank pm leaves it blank
      openDiscoveryModal({ id: "disc-1", title: "Legacy Entry", pm: "" });
      assert.equal(mockEls["discovery-form-pm"].value, "");

      // 5. Brand-new Interview Session modal defaults PM to profileState.name; edit leaves blank pm blank
      openBacklogModal(null);
      assert.equal(mockEls["backlog-form-pm"].value, "Alex Morgan");
      openBacklogModal({ id: "b-1", title: "Legacy Session", pm: "" });
      assert.equal(mockEls["backlog-form-pm"].value, "");

      // 6. Note -> Log Discovery uses linked backlog PM if set, else falls back to profileState.name
      openDiscoveryFromNote({ note: { id: "note-a", title: "Interview: Session A", date: "2026-12-11" }, text: "Notes" });
      assert.equal(mockEls["discovery-form-pm"].value, "Alex Morgan");
      openDiscoveryFromNote({ note: { id: "note-b", title: "Interview: Session B", date: "2026-12-11" }, text: "Notes" });
      assert.equal(mockEls["discovery-form-pm"].value, "Sam Lee");
    } finally {
      document.getElementById = origGetById;
      store.profileState = prevProfile;
      store.discoveryState = prevDiscovery;
    }
  });
});
