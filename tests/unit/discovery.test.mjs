import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BACKLOG_STATUSES,
  normalizeDiscoveryState,
  getFilteredBacklogItems,
  computeDiscoveryMetrics,
  buildGeminiStreamPrompt,
  buildGeminiEntryPrompt,
} from "../../cockpit-app/src/planes/discovery.js";

describe("planes/discovery", () => {
  it("normalizeDiscoveryState provides clean defaults and normalizes entries and backlog", () => {
    const state = normalizeDiscoveryState({
      weeklyTarget: 3,
      quarterlyTarget: 30,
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

    assert.equal(state.weeklyTarget, 3);
    assert.equal(state.quarterlyTarget, 30);
    assert.equal(state.entries.length, 1);
    assert.deepEqual(state.entries[0].linkedProblems, ["Scope Drift", "Manual Sync"]);
    assert.deepEqual(state.entries[0].tags, ["q4", "workflow"]);
    assert.equal(state.backlog.length, 1);
    assert.equal(state.backlog[0].status, "Scheduled");
  });

  it("supports PM attachment, Cancelled/Declined/Deferred statuses, and Upcoming status filtering", () => {
    for (const status of ["Cancelled", "Declined", "Deferred"]) {
      assert.ok(BACKLOG_STATUSES.includes(status), `Expected ${status} in BACKLOG_STATUSES`);
    }

    const state = normalizeDiscoveryState({
      entries: [
        { id: "d1", title: "Interview summary", pm: "  Sarah Chen  " },
      ],
      backlog: [
        { id: "b1", title: "Alex", status: "Needs Scheduling", pm: "Sarah Chen" },
        { id: "b2", title: "Blake", status: "Scheduled", pm: "Jordan Lee" },
        { id: "b3", title: "Casey", status: "Completed" },
        { id: "b4", title: "Devon", status: "Cancelled" },
        { id: "b5", title: "Eli", status: "Declined" },
        { id: "b6", title: "Fran", status: "Deferred" },
      ],
    });

    assert.equal(state.entries[0].pm, "Sarah Chen");
    assert.equal(state.backlog[0].pm, "Sarah Chen");
    assert.equal(state.backlog[3].status, "Cancelled");
    assert.equal(state.backlog[4].status, "Declined");
    assert.equal(state.backlog[5].status, "Deferred");

    const active = getFilteredBacklogItems(state.backlog, "active");
    assert.deepEqual(active.map((b) => b.id), ["b1", "b2"]);

    const activeWithPending = getFilteredBacklogItems(state.backlog, "active", new Set(["b4"]));
    assert.deepEqual(activeWithPending.map((b) => b.id), ["b1", "b2", "b4"]);

    const all = getFilteredBacklogItems(state.backlog, "all");
    assert.equal(all.length, 6);

    const deferred = getFilteredBacklogItems(state.backlog, "Deferred");
    assert.deepEqual(deferred.map((b) => b.id), ["b6"]);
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
});
