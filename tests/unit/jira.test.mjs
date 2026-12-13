import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  compareEpicsByPriorityAndKey,
  renderJiraPriorityIcon,
  renderJiraStatusPill,
} from "../../cockpit-app/src/planes/jira.js";

describe("planes/jira", () => {
  it("compareEpicsByPriorityAndKey sorts by all 10 Atlassian priorities descending then key ascending", () => {
    const input = [
      { key: "PM-112", priority: "Trivial" },
      { key: "PM-111", priority: "Low" },
      { key: "PM-113", priority: "Minor" },
      { key: "PM-110", priority: "Medium" },
      { key: "PM-108", priority: "High" },
      { key: "PM-9", priority: "High" },
      { key: "PM-107", priority: "High" },
      { key: "PM-120", priority: "Highest" },
      { key: "PM-122", priority: "Major" },
      { key: "PM-123", priority: "Critical" },
      { key: "PM-124", priority: "Blocker" },
      { key: "PM-114", priority: "Lowest" },
      { key: "PM-121", priority: "" },
    ];
    const sorted = [...input].sort(compareEpicsByPriorityAndKey).map((e) => e.key);
    assert.deepEqual(sorted, [
      "PM-124",
      "PM-123",
      "PM-122",
      "PM-120",
      "PM-9",
      "PM-107",
      "PM-108",
      "PM-110",
      "PM-111",
      "PM-114",
      "PM-113",
      "PM-112",
      "PM-121",
    ]);
  });

  it("renderJiraPriorityIcon renders Atlassian SVG icons for all 10 levels and omits blank/unknown", () => {
    const levels = [
      "Blocker",
      "Critical",
      "Major",
      "Highest",
      "High",
      "Medium",
      "Low",
      "Lowest",
      "Minor",
      "Trivial",
    ];
    for (const level of levels) {
      const html = renderJiraPriorityIcon(level);
      assert.match(html, /class="jira-prio-icon"/);
      assert.match(html, new RegExp(`title="Priority: ${level}"`));
      assert.match(html, /<svg viewBox="0 0 16 16"/);
    }
    assert.equal(renderJiraPriorityIcon(""), "");
    assert.equal(renderJiraPriorityIcon("   "), "");
    assert.equal(renderJiraPriorityIcon("Unknown"), "");
  });

  it("renderJiraStatusPill maps status and statusCategory to existing pill classes", () => {
    assert.equal(renderJiraStatusPill({ status: "" }), "");
    assert.match(
      renderJiraStatusPill({ status: "To Do", statusCategory: "todo" }),
      /<span class="epic-status-pill">To Do<\/span>/
    );
    assert.match(
      renderJiraStatusPill({ status: "In Progress", statusCategory: "inprogress" }),
      /<span class="epic-status-pill is-inprogress">In Progress<\/span>/
    );
    assert.match(
      renderJiraStatusPill({ status: "Done", statusCategory: "done" }),
      /<span class="epic-status-pill is-done">Done<\/span>/
    );
    assert.match(
      renderJiraStatusPill({ status: "Blocked", statusCategory: "inprogress" }),
      /<span class="epic-status-pill is-blocked">Blocked<\/span>/
    );
  });
});
