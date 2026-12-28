import "./helpers/dom-stub.mjs";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import { store, ui } from "../../cockpit-app/src/core/state.js";
import { getLocalDateStr } from "../../cockpit-app/src/core/utils.js";
import {
  registerThisWeekHooks,
  getCurrentWeekBounds,
  formatWeekDateLabel,
  selectStarredP0Todos,
  selectKeyMeetingsForWeek,
  selectActionableDiscovery,
  renderThisWeek,
  bindThisWeekEvents,
} from "../../cockpit-app/src/planes/thisWeek.js";

function createFakeElement() {
  const listeners = new Map();
  let html = "";
  const children = new Map();
  return {
    textContent: "",
    get innerHTML() {
      return html;
    },
    set innerHTML(val) {
      html = String(val);
    },
    registerChild(selector, el) {
      children.set(selector, el);
    },
    querySelector(selector) {
      return children.has(selector) ? children.get(selector) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event) {
      for (const fn of listeners.get(type) || []) {
        fn(event);
      }
    },
  };
}

function makeClickTarget(attrs = {}) {
  const el = Object.create(globalThis.Element.prototype);
  el.closest = (selector) => {
    if (selector === "[data-tw-action]" && "data-tw-action" in attrs) {
      return {
        getAttribute: (name) => (name in attrs ? attrs[name] : null),
      };
    }
    return null;
  };
  return el;
}

describe("This Week dashboard", () => {
  const origGetElementById = globalThis.document.getElementById;
  const origElement = globalThis.Element;
  let origTodosState;
  let origNotesState;
  let origDiscoveryState;
  let origSearchQuery;

  beforeEach(() => {
    origTodosState = store.todosState;
    origNotesState = store.notesState;
    origDiscoveryState = store.discoveryState;
    origSearchQuery = ui.searchQuery;
    if (typeof globalThis.Element === "undefined") {
      globalThis.Element = class FakeElement {};
    }
  });

  afterEach(() => {
    globalThis.document.getElementById = origGetElementById;
    if (origElement === undefined) delete globalThis.Element;
    else globalThis.Element = origElement;
    store.todosState = origTodosState;
    store.notesState = origNotesState;
    store.discoveryState = origDiscoveryState;
    ui.searchQuery = origSearchQuery;
    registerThisWeekHooks({});
  });

  describe("getCurrentWeekBounds", () => {
    it("computes Monday–Sunday bounds for weekday, Monday, Sunday, and cross-year dates", () => {
      const thursday = new Date(2026, 11, 24);
      assert.deepEqual(
        { start: getCurrentWeekBounds(thursday).start, end: getCurrentWeekBounds(thursday).end },
        { start: "2026-12-21", end: "2026-12-27" }
      );

      const monday = new Date(2026, 11, 21);
      assert.deepEqual(
        { start: getCurrentWeekBounds(monday).start, end: getCurrentWeekBounds(monday).end },
        { start: "2026-12-21", end: "2026-12-27" }
      );

      const sunday = new Date(2026, 11, 27);
      assert.deepEqual(
        { start: getCurrentWeekBounds(sunday).start, end: getCurrentWeekBounds(sunday).end },
        { start: "2026-12-21", end: "2026-12-27" }
      );

      const newYearWeek = new Date(2026, 11, 31);
      const ny = getCurrentWeekBounds(newYearWeek);
      assert.equal(ny.start, "2026-12-28");
      assert.equal(ny.end, "2027-01-03");
      assert.match(ny.label, /–/);

      // Default parameter (today)
      const nowBounds = getCurrentWeekBounds();
      assert.match(nowBounds.start, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(nowBounds.end, /^\d{4}-\d{2}-\d{2}$/);
    });
  });

  describe("formatWeekDateLabel", () => {
    it("formats valid YYYY-MM-DD and returns empty string for invalid or empty inputs", () => {
      assert.ok(formatWeekDateLabel("2026-12-24").length > 0);
      assert.equal(formatWeekDateLabel(""), "");
      assert.equal(formatWeekDateLabel(null), "");
      assert.equal(formatWeekDateLabel("not-a-date"), "");
      assert.equal(formatWeekDateLabel("2026/12/24"), "");
      assert.equal(formatWeekDateLabel("2026-12-24x"), "");
      assert.equal(formatWeekDateLabel("2026-02-31"), "");
    });
  });

  describe("selectStarredP0Todos", () => {
    it("handles non-array inputs and filters out unstarred, non-P0, and null items", () => {
      assert.deepEqual(selectStarredP0Todos(null), []);
      assert.deepEqual(selectStarredP0Todos(undefined), []);
      assert.deepEqual(
        selectStarredP0Todos([
          null,
          { id: "1", text: "Unstarred P0", starred: false, priority: "P0" },
          { id: "2", text: "Starred P1", starred: true, priority: "P1" },
          { id: "3", text: "Starred none", starred: true, priority: "none" },
        ]),
        []
      );
    });

    it("sorts doing before todo before done, then targetDate (blanks last), then text", () => {
      const refDate = new Date(2026, 11, 16); // Wed, Dec 16 (week Dec 14–Dec 20)
      const todos = [
        { id: "done-legacy", text: "Legacy done", starred: true, priority: "P0", done: true, targetDate: "2026-12-20" },
        { id: "done-status", text: "Status done", starred: true, priority: "P0", status: "done", targetDate: "2026-12-20" },
        { id: "todo-no-date-b", text: "Beta", starred: true, priority: "P0" },
        { id: "todo-no-date-a", text: "Alpha", starred: true, priority: "P0", status: "todo" },
        { id: "todo-no-text-1", starred: true, priority: "P0", status: "todo", targetDate: "" },
        { id: "todo-no-text-2", text: undefined, starred: true, priority: "P0", status: "todo", targetDate: "" },
        { id: "todo-dated", text: "Dated", starred: true, priority: "P0", status: "todo", targetDate: "2026-12-25" },
        { id: "doing-later", text: "Doing later", starred: true, priority: "P0", status: "doing", targetDate: "2026-12-26" },
        { id: "doing-earlier", text: "Doing earlier", starred: true, priority: "P0", status: "doing", targetDate: "2026-12-22" },
      ];
      assert.deepEqual(
        selectStarredP0Todos(todos, "", refDate).map((t) => t.id),
        [
          "doing-earlier",
          "doing-later",
          "todo-dated",
          "todo-no-text-1",
          "todo-no-text-2",
          "todo-no-date-a",
          "todo-no-date-b",
          "done-legacy",
          "done-status",
        ]
      );
    });

    it("limits done items to the current week (Mon–Sun) using updatedAt -> createdAt -> targetDate while keeping all open items", () => {
      const refDate = new Date(2026, 11, 24); // Thu, Dec 24 (week Mon Dec 21 – Sun Dec 27)
      const todos = [
        { id: "open-ancient", text: "Old open", starred: true, priority: "P0", status: "todo", createdAt: "2026-09-01T10:00:00.000Z" },
        { id: "open-dateless", text: "Dateless open", starred: true, priority: "P0", status: "doing" },
        { id: "done-before-week", text: "Done Sun prior", starred: true, priority: "P0", status: "done", updatedAt: "2026-12-20T12:00:00.000Z" },
        { id: "done-week-start", text: "Done Mon start", starred: true, priority: "P0", status: "done", updatedAt: "2026-12-21T12:00:00.000Z" },
        { id: "done-midweek", text: "Done Thu", starred: true, priority: "P0", status: "done", updatedAt: "2026-12-24T15:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" },
        { id: "done-week-end", text: "Done Sun end", starred: true, priority: "P0", status: "done", updatedAt: "2026-12-27T12:00:00.000Z" },
        { id: "done-after-week", text: "Done Mon next", starred: true, priority: "P0", status: "done", updatedAt: "2026-12-28T12:00:00.000Z" },
        { id: "done-created-fallback", text: "Done created fallback", starred: true, priority: "P0", done: true, createdAt: "2026-12-23T12:00:00.000Z" },
        { id: "done-target-fallback", text: "Done target fallback", starred: true, priority: "P0", done: true, targetDate: "2026-12-22" },
        { id: "done-invalid-date", text: "Done invalid date", starred: true, priority: "P0", done: true, updatedAt: "not-a-date" },
        { id: "done-blank-date", text: "Done blank date", starred: true, priority: "P0", done: true, updatedAt: "   " },
        { id: "done-no-dates", text: "Done no dates", starred: true, priority: "P0", done: true },
      ];
      assert.deepEqual(
        selectStarredP0Todos(todos, "", refDate).map((t) => t.id),
        [
          "open-dateless",
          "open-ancient",
          "done-target-fallback",
          "done-created-fallback",
          "done-week-start",
          "done-week-end",
          "done-midweek",
        ]
      );
    });

    it("filters case-insensitively by text, targetDate, or normalized status", () => {
      const todos = [
        { id: "1", text: "Finalize roadmap deck", starred: true, priority: "P0", status: "doing", targetDate: "2026-12-24" },
        { id: "2", text: undefined, starred: true, priority: "P0", status: "todo", targetDate: "" },
      ];
      assert.deepEqual(selectStarredP0Todos(todos, "  DECK  ").map((t) => t.id), ["1"]);
      assert.deepEqual(selectStarredP0Todos(todos, "2026-12-24").map((t) => t.id), ["1"]);
      assert.deepEqual(selectStarredP0Todos(todos, "doing").map((t) => t.id), ["1"]);
      assert.deepEqual(selectStarredP0Todos(todos, "missing"), []);
      assert.equal(selectStarredP0Todos(todos, "   ").length, 2);
    });
  });

  describe("selectKeyMeetingsForWeek", () => {
    const week = { start: "2026-12-21", end: "2026-12-27" };

    it("handles non-array inputs and excludes out-of-week, unstarred, and null entries", () => {
      assert.deepEqual(selectKeyMeetingsForWeek(null, week), []);
      assert.deepEqual(
        selectKeyMeetingsForWeek(
          [
            null,
            { id: "1", title: "Before", date: "2026-12-20", starred: true },
            { id: "2", title: "After", date: "2026-12-28", starred: true },
            { id: "3", title: "Unstarred", date: "2026-12-22", starred: false },
            { id: "4", title: "Malformed", date: "2026-12-22x", starred: true },
            { id: "5", title: "Rollover", date: "2026-02-31", starred: true },
          ],
          week
        ),
        []
      );
    });

    it("sorts by date, then numeric order (ordered before unordered), then title", () => {
      const notes = [
        { id: "no-order-b", title: "Zebra", date: "2026-12-23", starred: true },
        { id: "no-order-a", title: "Alpha", date: "2026-12-23", starred: true },
        { id: "no-title-1", date: "2026-12-23", starred: true },
        { id: "no-title-2", title: undefined, date: "2026-12-23", starred: true },
        { id: "order-2", title: "Second", date: "2026-12-23", starred: true, order: 2000 },
        { id: "order-1", title: "First", date: "2026-12-23", starred: true, order: 1000 },
        { id: "earlier", title: "Monday", date: "2026-12-21", starred: true },
        { id: "order-nan", title: "NaN order", date: "2026-12-23", starred: true, order: Number.NaN },
      ];
      assert.deepEqual(
        selectKeyMeetingsForWeek(notes, week).map((n) => n.id),
        ["earlier", "order-1", "order-2", "no-title-1", "no-title-2", "no-order-a", "order-nan", "no-order-b"]
      );
      // Explicit missing-title pair and unordered-before-ordered pair in both positions
      assert.deepEqual(
        selectKeyMeetingsForWeek(
          [
            { id: "has-title", date: "2026-12-23", starred: true, title: "Z" },
            { id: "no-title", date: "2026-12-23", starred: true },
          ],
          week
        ).map((n) => n.id),
        ["no-title", "has-title"]
      );
      assert.deepEqual(
        selectKeyMeetingsForWeek(
          [
            { id: "ordered", date: "2026-12-23", starred: true, title: "A", order: 1 },
            { id: "unordered", date: "2026-12-23", starred: true, title: "B" },
          ],
          week
        ).map((n) => n.id),
        ["ordered", "unordered"]
      );
    });

    it("filters by title or date", () => {
      const notes = [
        { id: "1", title: "Design Crit", date: "2026-12-23", starred: true },
        { id: "2", title: "Eng Sync", date: "2026-12-24", starred: true },
      ];
      assert.deepEqual(selectKeyMeetingsForWeek(notes, week, "crit").map((n) => n.id), ["1"]);
      assert.deepEqual(selectKeyMeetingsForWeek(notes, week, "2026-12-24").map((n) => n.id), ["2"]);
      assert.deepEqual(selectKeyMeetingsForWeek(notes, week, "nope"), []);
    });
  });

  describe("selectActionableDiscovery", () => {
    it("handles non-array inputs and only includes HITL statuses", () => {
      assert.deepEqual(selectActionableDiscovery(null), []);
      const backlog = [
        null,
        { id: "1", title: "New", status: "New" },
        { id: "2", title: "Scheduled", status: "Scheduled" },
        { id: "3", title: "Analyzed", status: "Analyzed" },
        { id: "4", title: "Deferred", status: "Deferred" },
        { id: "5", title: "Canceled", status: "Canceled" },
        { id: "6", title: "Declined", status: "Declined" },
      ];
      assert.deepEqual(selectActionableDiscovery(backlog), []);
    });

    it("sorts Notes Captured before Needs Scheduling, then scheduledDate (blanks last), then title", () => {
      const backlog = [
        { id: "ns-blank-b", title: "Beta", status: "Needs Scheduling" },
        { id: "ns-blank-a", title: "Alpha", status: "Needs Scheduling" },
        { id: "ns-no-title-1", status: "Needs Scheduling" },
        { id: "ns-no-title-2", title: undefined, status: "Needs Scheduling" },
        { id: "ns-dated", title: "Dated", status: "Needs Scheduling", scheduledDate: "2026-12-29" },
        { id: "nc-late", title: "Later capture", status: "Notes Captured", scheduledDate: "2026-12-25" },
        { id: "nc-early", title: "Early capture", status: "Notes Captured", scheduledDate: "2026-12-22" },
      ];
      assert.deepEqual(
        selectActionableDiscovery(backlog).map((b) => b.id),
        ["nc-early", "nc-late", "ns-dated", "ns-no-title-1", "ns-no-title-2", "ns-blank-a", "ns-blank-b"]
      );
    });

    it("filters by topic, persona, type, status, scheduledDate, or title", () => {
      const backlog = [
        {
          id: "1",
          title: "Reporting lead",
          topic: "Export latency",
          persona: "Leader",
          type: "Interview",
          status: "Needs Scheduling",
          scheduledDate: "2026-12-28",
        },
      ];
      assert.equal(selectActionableDiscovery(backlog, "latency").length, 1);
      assert.equal(selectActionableDiscovery(backlog, "leader").length, 1);
      assert.equal(selectActionableDiscovery(backlog, "interview").length, 1);
      assert.equal(selectActionableDiscovery(backlog, "needs scheduling").length, 1);
      assert.equal(selectActionableDiscovery(backlog, "2026-12-28").length, 1);
      assert.equal(selectActionableDiscovery(backlog, "nope").length, 0);
    });
  });

  describe("renderThisWeek", () => {
    it("returns safely when #this-week-grid is missing", () => {
      globalThis.document.getElementById = () => null;
      assert.doesNotThrow(() => renderThisWeek());
    });

    it("renders empty states and tolerates null stores / missing range label", () => {
      const grid = createFakeElement();
      const todosEl = createFakeElement();
      const meetingsEl = createFakeElement();
      const discoveryEl = createFakeElement();
      grid.registerChild("#tw-widget-todos", todosEl);
      grid.registerChild("#tw-widget-meetings", meetingsEl);
      grid.registerChild("#tw-widget-discovery", discoveryEl);

      globalThis.document.getElementById = (id) => (id === "this-week-grid" ? grid : null);
      store.todosState = null;
      store.notesState = null;
      store.discoveryState = null;
      ui.searchQuery = "";

      renderThisWeek();

      assert.doesNotMatch(todosEl.innerHTML, /tw-widget-sub/);
      assert.doesNotMatch(todosEl.innerHTML, /tw-widget-count/);
      assert.match(todosEl.innerHTML, /No starred P0 to-dos right now\./);
      assert.doesNotMatch(meetingsEl.innerHTML, /tw-widget-sub/);
      assert.doesNotMatch(meetingsEl.innerHTML, /tw-widget-count/);
      assert.match(meetingsEl.innerHTML, /No starred meetings scheduled for/);
      assert.doesNotMatch(discoveryEl.innerHTML, /tw-widget-sub/);
      assert.doesNotMatch(discoveryEl.innerHTML, /tw-widget-count/);
      assert.match(discoveryEl.innerHTML, /All caught up/);
      assert.match(grid.innerHTML, /This Space for Rent/);
      assert.match(grid.innerHTML, /In Discovery/);
    });

    it("skips widget inner render when child widget containers are absent", () => {
      const grid = createFakeElement();
      const rangeLabel = createFakeElement();
      globalThis.document.getElementById = (id) => {
        if (id === "this-week-grid") return grid;
        if (id === "this-week-range-label") return rangeLabel;
        return null;
      };
      store.todosState = { todos: [] };
      store.notesState = { notes: [] };
      store.discoveryState = { backlog: [] };
      ui.searchQuery = undefined;

      renderThisWeek();
      assert.match(rangeLabel.textContent, /^Week of /);
    });

    it("renders populated widgets with progress, date states, singular counts, defaults, and escaped HTML", () => {
      const today = getLocalDateStr(0);
      const yesterday = getLocalDateStr(-1);
      const tomorrow = getLocalDateStr(1);

      const grid = createFakeElement();
      const rangeLabel = createFakeElement();
      const todosEl = createFakeElement();
      const meetingsEl = createFakeElement();
      const discoveryEl = createFakeElement();
      grid.registerChild("#tw-widget-todos", todosEl);
      grid.registerChild("#tw-widget-meetings", meetingsEl);
      grid.registerChild("#tw-widget-discovery", discoveryEl);

      globalThis.document.getElementById = (id) => {
        if (id === "this-week-grid") return grid;
        if (id === "this-week-range-label") return rangeLabel;
        return null;
      };

      store.todosState = {
        todos: [
          { id: "t1", text: "<script>alert(1)</script>", starred: true, priority: "P0", status: "doing", targetDate: yesterday },
          { id: "t2", text: "Today task", starred: true, priority: "P0", status: "todo", targetDate: today },
          { id: "t3", text: "", starred: true, priority: "P0", status: "todo", targetDate: "" },
          { id: "t4", text: "Shipped", starred: true, priority: "P0", status: "done", targetDate: tomorrow },
          { id: "t5", text: "Future open", starred: true, priority: "P0", status: "todo", targetDate: tomorrow },
        ],
      };

      store.notesState = {
        notes: [
          { id: "n1", title: "<b>Standup</b>", date: today, starred: true },
        ],
      };

      store.discoveryState = {
        backlog: [
          {
            id: "d1",
            title: "<img src=x>",
            persona: "PM",
            type: "Interview",
            topic: "Search",
            status: "Notes Captured",
            scheduledDate: yesterday,
          },
        ],
      };
      ui.searchQuery = "";

      renderThisWeek();

      // To-Dos assertions
      assert.doesNotMatch(todosEl.innerHTML, /Starred &amp; P0/);
      assert.doesNotMatch(todosEl.innerHTML, /open ·/);
      assert.match(todosEl.innerHTML, /width:20%/);
      assert.match(todosEl.innerHTML, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
      assert.match(todosEl.innerHTML, /\(Untitled to-do\)/);
      assert.match(todosEl.innerHTML, /is-overdue/);
      assert.match(todosEl.innerHTML, /is-today/);
      assert.match(todosEl.innerHTML, /is-done/);
      assert.match(todosEl.innerHTML, />Doing</);
      assert.match(todosEl.innerHTML, />To Do</);
      assert.match(todosEl.innerHTML, />Done</);
      assert.doesNotMatch(todosEl.innerHTML, /title="Today task"/);

      // Truncates to-do text > 100 chars with ellipsis and preserves full text in title tooltip
      const longText = "A".repeat(120);
      store.todosState = {
        todos: [{ id: "t-long", text: longText, starred: true, priority: "P0", status: "todo", targetDate: today }],
      };
      renderThisWeek();
      assert.match(todosEl.innerHTML, new RegExp(`title="${longText}">${"A".repeat(100)}\\.\\.\\.</td>`));

      // Key Meetings assertions (Today pill + escaping)
      assert.doesNotMatch(meetingsEl.innerHTML, /tw-widget-count/);
      assert.match(meetingsEl.innerHTML, /tw-today-tag">Today/);
      assert.match(meetingsEl.innerHTML, /&lt;b&gt;Standup&lt;\/b&gt;/);

      // Discovery assertions (meta + escaping + overdue)
      assert.doesNotMatch(discoveryEl.innerHTML, /tw-widget-count/);
      assert.match(discoveryEl.innerHTML, /&lt;img src=x&gt;/);
      assert.match(discoveryEl.innerHTML, /PM · Interview · Search/);
      assert.match(discoveryEl.innerHTML, /is-overdue/);

      // Compute actual week dates so notes fall inside current Mon–Sun week
      const week = getCurrentWeekBounds();
      store.notesState = {
        notes: [
          { id: "n2", title: "", date: week.start, starred: true },
          { id: "n3", title: "Weekly Wrap", date: week.end, starred: true },
          { id: "n4", title: "Malformed", date: `${week.start}x`, starred: true },
        ],
      };
      // Ensure non-today fallback label branch is exercised
      store.discoveryState = {
        backlog: [
          { id: "d2", title: "", status: "Needs Scheduling", scheduledDate: today },
          { id: "d3", title: "Upcoming", status: "Notes Captured", scheduledDate: tomorrow },
          { id: "d4", title: "Unscheduled", status: "Needs Scheduling", scheduledDate: "" },
        ],
      };

      renderThisWeek();

      assert.match(meetingsEl.innerHTML, /Untitled Meeting/);
      assert.doesNotMatch(meetingsEl.innerHTML, /Malformed/);
      if (week.start < today) {
        assert.match(meetingsEl.innerHTML, /tw-row is-past/);
        assert.match(meetingsEl.innerHTML, /tw-meeting-done-check/);
      } else {
        assert.doesNotMatch(meetingsEl.innerHTML, /tw-row is-past/);
        assert.doesNotMatch(meetingsEl.innerHTML, /tw-meeting-done-check/);
      }
      assert.match(discoveryEl.innerHTML, /Untitled item/);
      assert.match(discoveryEl.innerHTML, /is-today/);
      assert.doesNotMatch(discoveryEl.innerHTML, /tw-disc-meta/);
      assert.match(discoveryEl.innerHTML, />—</);
    });

    it("marks past meetings in the current week as completed regardless of weekday", () => {
      mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T12:00:00") });
      try {
        const grid = createFakeElement();
        const todosEl = createFakeElement();
        const meetingsEl = createFakeElement();
        const discoveryEl = createFakeElement();
        grid.registerChild("#tw-widget-todos", todosEl);
        grid.registerChild("#tw-widget-meetings", meetingsEl);
        grid.registerChild("#tw-widget-discovery", discoveryEl);

        globalThis.document.getElementById = (id) => (id === "this-week-grid" ? grid : null);
        store.todosState = { todos: [] };
        store.notesState = {
          notes: [
            { id: "past-mtg", title: "Monday Kickoff", date: "2026-12-28", starred: true },
            { id: "today-mtg", title: "Wednesday Sync", date: "2026-12-30", starred: true },
          ],
        };
        store.discoveryState = { backlog: [] };
        ui.searchQuery = "";

        renderThisWeek();

        assert.match(meetingsEl.innerHTML, /tw-row is-past/);
        assert.match(meetingsEl.innerHTML, /tw-meeting-done-check/);
        assert.match(meetingsEl.innerHTML, /Monday Kickoff/);
        assert.match(meetingsEl.innerHTML, /tw-today-tag">Today/);
      } finally {
        mock.timers.reset();
      }
    });
  });

  describe("bindThisWeekEvents and registerThisWeekHooks", () => {
    it("returns safely when #this-week-grid is missing", () => {
      globalThis.document.getElementById = () => null;
      assert.doesNotThrow(() => bindThisWeekEvents());
    });

    it("routes clicks to hooks and ignores non-action or unregistered targets", () => {
      const grid = createFakeElement();
      globalThis.document.getElementById = (id) => (id === "this-week-grid" ? grid : null);

      const calls = [];
      registerThisWeekHooks({
        switchView: (v) => calls.push(["switchView", v]),
        openNoteById: (id) => calls.push(["openNoteById", id]),
        openTodoById: (id) => calls.push(["openTodoById", id]),
        openDiscoveryItemById: (id) => calls.push(["openDiscoveryItemById", id]),
      });
      bindThisWeekEvents();

      // Non-Element target
      grid.dispatch("click", { target: null });
      // Element without data-tw-action
      grid.dispatch("click", { target: makeClickTarget({}) });
      // Action actions
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-todo", "data-todo-id": "td-1" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-todo" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-todos" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-notes" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-note", "data-note-id": "note-42" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-note" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-discovery-item", "data-backlog-id": "bk-1" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-discovery-item" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-discovery" }) });
      grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "unknown" }) });

      assert.deepEqual(calls, [
        ["openTodoById", "td-1"],
        ["switchView", "todos"],
        ["switchView", "todos"],
        ["switchView", "notes"],
        ["openNoteById", "note-42"],
        ["openDiscoveryItemById", "bk-1"],
        ["switchView", "discovery"],
        ["switchView", "discovery"],
      ]);

      // Reset hooks to empty/undefined to cover optional chaining fallbacks
      registerThisWeekHooks();
      assert.doesNotThrow(() => {
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-todo", "data-todo-id": "td-1" }) });
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-todos" }) });
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-notes" }) });
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-note", "data-note-id": "n1" }) });
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-discovery-item", "data-backlog-id": "bk-1" }) });
        grid.dispatch("click", { target: makeClickTarget({ "data-tw-action": "open-discovery" }) });
      });
    });
  });
});
