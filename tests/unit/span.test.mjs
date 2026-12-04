import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../../app/src/core/state.js";
import {
  getCurrentSprint,
  compareSpanValues,
  normalizeSpanInput,
  parseSpanTimestamp,
} from "../../app/src/core/span.js";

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
});
