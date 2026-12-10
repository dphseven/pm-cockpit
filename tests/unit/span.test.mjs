import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../../cockpit-app/src/core/state.js";
import {
  getCurrentSprint,
  compareSpanValues,
  normalizeSpanInput,
  parseSpanTimestamp,
  getDominantQuarter,
  doesIntentMatchQuarter,
} from "../../cockpit-app/src/core/span.js";

describe("core/span", () => {
  beforeEach(() => {
    store.piCalendar = [
      { pi: "26.7", sprint: "26.7.1", startDate: "2026-10-01", endDate: "2026-10-14" },
      { pi: "26.8", sprint: "26.8.1", startDate: "2026-11-15", endDate: "2026-11-28" },
      { pi: "26.8", sprint: "26.8.2", startDate: "2026-11-29", endDate: "2026-12-12" },
      { pi: "27.1", sprint: "27.1.1", startDate: "2027-01-01", endDate: "2027-01-14" },
    ];
  });

  it("getCurrentSprint matches date inside sprint range and returns null outside or when empty", () => {
    assert.equal(getCurrentSprint("2026-12-04")?.sprint, "26.8.2");
    assert.equal(getCurrentSprint("2025-01-01"), null);
    store.piCalendar = [];
    assert.equal(getCurrentSprint("2026-12-04"), null);
  });

  it("parseSpanTimestamp resolves PI start/end from piCalendar", () => {
    const start = parseSpanTimestamp("PI 26.8", false);
    const end = parseSpanTimestamp("PI 26.8", true);
    assert.equal(start, new Date("2026-11-15T00:00:00").getTime());
    assert.equal(end, new Date("2026-12-12T00:00:00").getTime());
  });

  it("parseSpanTimestamp resolves quarters, months, and ISO/slash dates", () => {
    assert.equal(
      parseSpanTimestamp("Q2 2027", false),
      new Date(2027, 3, 1).getTime()
    );
    assert.equal(
      parseSpanTimestamp("Q2 2027", true),
      new Date(2027, 6, 0).getTime()
    );
    assert.equal(
      parseSpanTimestamp("2027-03-15"),
      new Date(2027, 2, 15).getTime()
    );
    assert.equal(
      parseSpanTimestamp("3/15/27"),
      new Date(2027, 2, 15).getTime()
    );
    assert.equal(parseSpanTimestamp(""), null);
    assert.equal(parseSpanTimestamp("Q2", false), new Date(new Date().getFullYear(), 3, 1).getTime());
    assert.equal(parseSpanTimestamp("Nov 26 2027"), new Date(2027, 10, 26).getTime());
    assert.equal(parseSpanTimestamp("Nov", false), new Date(new Date().getFullYear(), 10, 1).getTime());
    assert.equal(parseSpanTimestamp("Nov", true), new Date(new Date().getFullYear(), 11, 0).getTime());
    assert.equal(parseSpanTimestamp("3/15"), new Date(new Date().getFullYear(), 2, 15).getTime());
    assert.equal(parseSpanTimestamp("unrecognized-span"), null);
  });

  it("compareSpanValues orders chronologically and puts empty strings last", () => {
    const items = ["", "Q2 2027", "PI 26.8", "PI 27.1", ""];
    items.sort(compareSpanValues);
    assert.deepEqual(items, ["PI 26.8", "PI 27.1", "Q2 2027", "", ""]);
    assert.equal(compareSpanValues("", ""), 0);
    assert.ok(compareSpanValues("alpha", "beta") < 0);
  });

  it("normalizeSpanInput resolves explicit values unchanged and bumps ambiguous end past refStart", () => {
    assert.equal(normalizeSpanInput("  PI 26.8  "), "PI 26.8");
    assert.equal(normalizeSpanInput(""), "");

    // Ambiguous quarter bumped past refStartRaw & non-bumped Q4
    const endQ = normalizeSpanInput("Q1", "Q3 2027");
    assert.equal(endQ, "Q1 2028");
    assert.match(normalizeSpanInput("Q4"), /^Q4 20\d{2}$/);

    // Ambiguous PI without year prefix (with & without current sprint in piCalendar)
    assert.match(normalizeSpanInput("PI 8"), /^PI \d{2}\.8$/);
    const todayIso = new Date().toISOString().slice(0, 10);
    store.piCalendar.push({ pi: "26.5", sprint: "26.5.1", startDate: "2000-01-01", endDate: "2099-12-31" });
    assert.match(normalizeSpanInput("PI 1", "2099-01-01"), /^PI \d{2}\.1$/);
    assert.match(normalizeSpanInput("PI 9"), /^PI \d{2}\.9$/);
    assert.match(normalizeSpanInput("PI 8", todayIso), /^PI \d{2}\.8$/);

    // Ambiguous month & slash dates (including bumpIfBeforeRef and current/future months)
    assert.match(normalizeSpanInput("Nov 26", "Dec 20 2026"), /^Nov 26 20\d{2}$/);
    assert.match(normalizeSpanInput("Dec"), /^Dec 20\d{2}$/);
    assert.match(normalizeSpanInput("Jan", "2099-01-01"), /^Jan 20\d{2}$/);
    assert.match(normalizeSpanInput("Feb 10", "2099-01-01"), /^Feb 10 20\d{2}$/);
    assert.match(normalizeSpanInput("12/20"), /^12\/20\/20\d{2}$/);
    assert.match(normalizeSpanInput("9/26", "12/1/2026"), /^9\/26\/20\d{2}$/);
    assert.match(normalizeSpanInput("2/10", "2099-01-01"), /^2\/10\/20\d{2}$/);
    assert.equal(normalizeSpanInput("13/40"), "13/40");
    assert.equal(normalizeSpanInput("backlog"), "backlog");
  });

  it("getDominantQuarter picks the quarter with the most overlapping days", () => {
    store.piCalendar.push(
      { pi: "26.9", sprint: "26.9.1", startDate: "2026-12-01", endDate: "2027-01-05" }, // 31d in Q4 2026, 5d in Q1 2027
      { pi: "27.2", sprint: "27.2.1", startDate: "2026-12-25", endDate: "2027-01-31" }  // 7d in Q4 2026, 31d in Q1 2027
    );
    assert.deepEqual(getDominantQuarter("PI 26.9"), { quarter: 4, year: 2026 });
    assert.deepEqual(getDominantQuarter("PI 27.2"), { quarter: 1, year: 2027 });
    assert.deepEqual(getDominantQuarter("PI 26.8"), { quarter: 4, year: 2026 });
  });

  it("doesIntentMatchQuarter matches PI spans by dominant quarter overlap", () => {
    const now = new Date(2026, 11, 4); // Dec 4, 2026 (Q4 2026)
    store.piCalendar.push(
      { pi: "26.9", sprint: "26.9.1", startDate: "2026-12-01", endDate: "2027-01-05" }
    );
    const q4Intent = { start: "PI 26.9", end: "PI 26.9" };
    assert.equal(doesIntentMatchQuarter(q4Intent, 4, now), true);
    assert.equal(doesIntentMatchQuarter(q4Intent, 1, now), false);

    const multiSpan = { start: "PI 26.8", end: "PI 27.1" };
    assert.equal(doesIntentMatchQuarter(multiSpan, 4, now), true);
    assert.equal(doesIntentMatchQuarter(multiSpan, 1, now), true);
    assert.equal(doesIntentMatchQuarter(multiSpan, 2, now), false);

    // Single resolved bound (startDom only, and endDom only)
    assert.equal(doesIntentMatchQuarter({ start: "PI 26.8", end: "unknown" }, 4, now), true);
    assert.equal(doesIntentMatchQuarter({ start: "unknown", end: "PI 26.8" }, 4, now), true);
    // Horizon fallback when neither start nor end resolves
    assert.equal(doesIntentMatchQuarter({ horizon: "Q4" }, 4, now), true);
    assert.equal(doesIntentMatchQuarter({ start: "unknown", end: "" }, 1, now), false);
    assert.equal(getDominantQuarter("unrecognized"), null);
  });
});
