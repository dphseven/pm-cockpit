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

  it("getCurrentSprint matches date inside sprint range and returns null outside", () => {
    assert.equal(getCurrentSprint("2026-12-04")?.sprint, "26.8.2");
    assert.equal(getCurrentSprint("2025-01-01"), null);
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
  });

  it("compareSpanValues orders chronologically and puts empty strings last", () => {
    const items = ["", "Q2 2027", "PI 26.8", "PI 27.1", ""];
    items.sort(compareSpanValues);
    assert.deepEqual(items, ["PI 26.8", "PI 27.1", "Q2 2027", "", ""]);
  });

  it("normalizeSpanInput resolves explicit values unchanged and bumps ambiguous end past refStart", () => {
    assert.equal(normalizeSpanInput("  PI 26.8  "), "PI 26.8");
    assert.equal(normalizeSpanInput(""), "");

    // Ambiguous quarter bumped past refStartRaw
    const endQ = normalizeSpanInput("Q1", "Q3 2027");
    assert.equal(endQ, "Q1 2028");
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
  });
});
