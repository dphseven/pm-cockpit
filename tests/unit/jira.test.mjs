import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { compareEpicsByPriorityAndKey } from "../../cockpit-app/src/planes/jira.js";

describe("planes/jira", () => {
  it("compareEpicsByPriorityAndKey sorts by priority descending then key ascending", () => {
    const input = [
      { key: "PM-111", priority: "Low" },
      { key: "PM-110", priority: "Medium" },
      { key: "PM-108", priority: "High" },
      { key: "PM-9", priority: "High" },
      { key: "PM-107", priority: "High" },
      { key: "PM-120", priority: "Highest" },
      { key: "PM-121", priority: "" },
    ];
    const sorted = [...input].sort(compareEpicsByPriorityAndKey).map((e) => e.key);
    assert.deepEqual(sorted, [
      "PM-120",
      "PM-9",
      "PM-107",
      "PM-108",
      "PM-110",
      "PM-111",
      "PM-121",
    ]);
  });
});
