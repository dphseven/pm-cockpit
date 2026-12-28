/**
 * @fileoverview "This Week" dashboard plane: Monday-morning 3×3 widget grid showing
 * starred P0 to-dos, starred meetings for the current week (Mon–Sun), and discovery
 * backlog items awaiting HITL action (`Needs Scheduling` or `Notes Captured`).
 *
 * Guidelines & Agent Considerations:
 * - Only imports from `../core/*` (enforced by `tests/unit/architecture.test.mjs`).
 * - Cross-plane navigation uses `registerThisWeekHooks()` (wired in `main.js`).
 * - Always escape dynamic text with `escapeHtml()` before injecting into `innerHTML`.
 */

import { store, ui } from "../core/state.js";
import { escapeHtml, getLocalDateStr } from "../core/utils.js";

const ACTIONABLE_DISCOVERY_STATUSES = new Set(["Needs Scheduling", "Notes Captured"]);
const RESERVED_SLOTS = [
  { label: "This Space for Rent", sub: "Reasonable rates. Accepts Jira points." },
  { label: "Coming Soon™", sub: "Right after we align on the alignment." },
  { label: "In Discovery", sub: "Asking users what widget goes here." },
];

let thisWeekHooks = {};

export function registerThisWeekHooks(hooks) {
  thisWeekHooks = hooks || {};
}

/**
 * Formats a Date object as local `YYYY-MM-DD`.
 * @param {Date} date
 * @returns {string}
 */
function toLocalIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns the Monday–Sunday local date bounds (`YYYY-MM-DD`) for the week containing `refDate`.
 * @param {Date} [refDate]
 * @returns {{ start: string, end: string, label: string }}
 */
export function getCurrentWeekBounds(refDate = new Date()) {
  const monday = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const day = monday.getDay();
  const offsetToMonday = day === 0 ? -6 : 1 - day;
  monday.setDate(monday.getDate() + offsetToMonday);

  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate());
  sunday.setDate(sunday.getDate() + 6);

  const fmt = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return {
    start: toLocalIsoDate(monday),
    end: toLocalIsoDate(sunday),
    label: `${fmt(monday)} – ${fmt(sunday)}`,
  };
}

/**
 * Returns true if `dateStr` is a strict, real calendar `YYYY-MM-DD` date.
 * Rejects malformed suffixes (`"2026-12-22x"`) and rollover dates (`"2026-02-31"`).
 * @param {unknown} dateStr
 * @returns {boolean}
 */
function isValidIsoDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(y, m - 1, day);
  return d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day;
}

/**
 * Formats a `YYYY-MM-DD` string as a concise weekday + month/day label (e.g. `Mon, Dec 21`).
 * @param {string} dateStr
 * @returns {string}
 */
export function formatWeekDateLabel(dateStr) {
  if (!isValidIsoDate(dateStr)) return "";
  const [y, m, day] = String(dateStr).trim().split("-").map(Number);
  const d = new Date(y, m - 1, day);
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function matchesSearch(query, ...fields) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  return fields.some((val) => String(val || "").toLowerCase().includes(q));
}

function normalizeTodoStatus(todo) {
  if (todo?.status === "doing") return "doing";
  if (todo?.status === "done" || todo?.done) return "done";
  return "todo";
}

function extractLocalDateStr(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (isValidIsoDate(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return "";
  return toLocalIsoDate(parsed);
}

/**
 * Selects to-dos that are both starred and priority P0, sorted with open items first.
 * Open (`todo`/`doing`) items are always shown regardless of age; `done` items are
 * limited to the current week (Mon–Sun) using `updatedAt` (falling back to `createdAt`,
 * then `targetDate`).
 * @param {Array<Record<string, any>>} todos
 * @param {string} [query]
 * @param {Date} [refDate]
 */
export function selectStarredP0Todos(todos, query = "", refDate = new Date()) {
  const statusRank = { doing: 0, todo: 1, done: 2 };
  const week = getCurrentWeekBounds(refDate);
  return (Array.isArray(todos) ? todos : [])
    .filter((t) => Boolean(t?.starred) && t?.priority === "P0")
    .filter((t) => {
      if (normalizeTodoStatus(t) !== "done") return true;
      const doneDate =
        extractLocalDateStr(t.updatedAt) ||
        extractLocalDateStr(t.createdAt) ||
        extractLocalDateStr(t.targetDate);
      return doneDate !== "" && doneDate >= week.start && doneDate <= week.end;
    })
    .filter((t) => matchesSearch(query, t.text, t.targetDate, normalizeTodoStatus(t)))
    .slice()
    .sort((a, b) => {
      const sa = statusRank[normalizeTodoStatus(a)];
      const sb = statusRank[normalizeTodoStatus(b)];
      if (sa !== sb) return sa - sb;
      const da = a.targetDate || "9999-12-31";
      const db = b.targetDate || "9999-12-31";
      if (da !== db) return da.localeCompare(db);
      return String(a.text || "").localeCompare(String(b.text || ""));
    });
}

/**
 * Selects starred meeting notes whose `date` falls within the given week bounds.
 * @param {Array<Record<string, any>>} notes
 * @param {{ start: string, end: string }} week
 * @param {string} [query]
 */
export function selectKeyMeetingsForWeek(notes, week, query = "") {
  return (Array.isArray(notes) ? notes : [])
    .filter((n) => Boolean(n?.starred) && isValidIsoDate(n?.date) && n.date >= week.start && n.date <= week.end)
    .filter((n) => matchesSearch(query, n.title, n.date))
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return String(a.date).localeCompare(String(b.date));
      const aHas = typeof a.order === "number" && Number.isFinite(a.order);
      const bHas = typeof b.order === "number" && Number.isFinite(b.order);
      if (aHas && bHas) return a.order - b.order;
      if (aHas) return -1;
      if (bHas) return 1;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });
}

/**
 * Selects discovery backlog items in HITL action statuses (`Needs Scheduling` or `Notes Captured`).
 * @param {Array<Record<string, any>>} backlog
 * @param {string} [query]
 */
export function selectActionableDiscovery(backlog, query = "") {
  const rank = { "Notes Captured": 0, "Needs Scheduling": 1 };
  return (Array.isArray(backlog) ? backlog : [])
    .filter((item) => ACTIONABLE_DISCOVERY_STATUSES.has(item?.status))
    .filter((item) => matchesSearch(query, item.title, item.topic, item.persona, item.type, item.status, item.scheduledDate))
    .slice()
    .sort((a, b) => {
      const ra = rank[a.status];
      const rb = rank[b.status];
      if (ra !== rb) return ra - rb;
      const da = a.scheduledDate || "9999-12-31";
      const db = b.scheduledDate || "9999-12-31";
      if (da !== db) return da.localeCompare(db);
      return String(a.title || "").localeCompare(String(b.title || ""));
    });
}

const TODO_TEXT_MAX_LENGTH = 100;

function truncateTodoText(text, maxLength = TODO_TEXT_MAX_LENGTH) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}...`;
}

function renderTodoStatusLabel(status) {
  if (status === "doing") return "Doing";
  if (status === "done") return "Done";
  return "To Do";
}

function renderTodosWidget(container, todos, todayStr) {
  const doneCount = todos.filter((t) => normalizeTodoStatus(t) === "done").length;
  const totalCount = todos.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const bodyHtml =
    totalCount === 0
      ? `<div class="tw-empty">No starred P0 to-dos right now.</div>`
      : `
        <div class="tw-progress" aria-label="${pct}% complete">
          <div class="tw-progress-bar" style="width:${pct}%"></div>
        </div>
        <div class="tw-table-wrap">
          <table class="tw-table">
            <thead>
              <tr>
                <th class="tw-col-status">Status</th>
                <th>To-Do</th>
                <th class="tw-col-date">Target Date</th>
              </tr>
            </thead>
            <tbody>
              ${todos
                .map((todo) => {
                  const status = normalizeTodoStatus(todo);
                  const dateLabel = todo.targetDate ? formatWeekDateLabel(todo.targetDate) : "—";
                  const dateClass =
                    todo.targetDate && status !== "done"
                      ? todo.targetDate < todayStr
                        ? "is-overdue"
                        : todo.targetDate === todayStr
                          ? "is-today"
                          : ""
                      : "";
                  const fullText = todo.text || "(Untitled to-do)";
                  const displayText = truncateTodoText(fullText);
                  const titleAttr = displayText !== fullText ? ` title="${escapeHtml(fullText)}"` : "";
                  return `
                    <tr class="tw-row ${status === "done" ? "is-done" : ""}" data-tw-action="open-todo" data-todo-id="${escapeHtml(todo.id)}">
                      <td class="tw-col-status">
                        <span class="tw-status-badge status-${status}">${renderTodoStatusLabel(status)}</span>
                      </td>
                      <td class="tw-cell-title"${titleAttr}>${escapeHtml(displayText)}</td>
                      <td class="tw-col-date ${dateClass}">${escapeHtml(dateLabel)}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;

  container.innerHTML = `
    <div class="tw-widget-header">
      <div class="tw-widget-title-wrap">
        <h2 class="tw-widget-title">To-Dos</h2>
      </div>
      <div class="tw-widget-actions">
        <button type="button" class="tw-widget-link" data-tw-action="open-todos">View all →</button>
      </div>
    </div>
    <div class="tw-widget-body">${bodyHtml}</div>
  `;
}

function renderMeetingsWidget(container, meetings, week, todayStr) {
  const count = meetings.length;
  const bodyHtml =
    count === 0
      ? `<div class="tw-empty">No starred meetings scheduled for ${escapeHtml(week.label)}.</div>`
      : `
        <div class="tw-table-wrap">
          <table class="tw-table">
            <thead>
              <tr>
                <th class="tw-col-date-left">Date</th>
                <th>Title</th>
              </tr>
            </thead>
            <tbody>
              ${meetings
                .map((note) => {
                  const isToday = note.date === todayStr;
                  const isPast = Boolean(note.date && note.date < todayStr);
                  const dateLabel = formatWeekDateLabel(note.date);
                  return `
                    <tr class="tw-row${isPast ? " is-past" : ""}" data-tw-action="open-note" data-note-id="${escapeHtml(note.id)}">
                      <td class="tw-col-date-left ${isToday ? "is-today" : ""}">
                        ${escapeHtml(dateLabel)}${isToday ? ' <span class="tw-today-tag">Today</span>' : ""}
                      </td>
                      <td class="tw-cell-title">${isPast ? '<span class="tw-meeting-done-check" aria-label="Completed">✓</span>' : ""}${escapeHtml(note.title || "Untitled Meeting")}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;

  container.innerHTML = `
    <div class="tw-widget-header">
      <div class="tw-widget-title-wrap">
        <h2 class="tw-widget-title">Key Meetings</h2>
      </div>
      <div class="tw-widget-actions">
        <button type="button" class="tw-widget-link" data-tw-action="open-notes">View all →</button>
      </div>
    </div>
    <div class="tw-widget-body">${bodyHtml}</div>
  `;
}

function renderDiscoveryWidget(container, items, todayStr) {
  const count = items.length;
  const bodyHtml =
    count === 0
      ? `<div class="tw-empty">All caught up — no items need scheduling or synthesis.</div>`
      : `
        <div class="tw-table-wrap">
          <table class="tw-table">
            <thead>
              <tr>
                <th class="tw-col-disc-status">Status</th>
                <th>Discovery Item</th>
                <th class="tw-col-date">Date</th>
              </tr>
            </thead>
            <tbody>
              ${items
                .map((item) => {
                  const metaParts = [item.persona, item.type, item.topic].filter(Boolean);
                  const dateLabel = item.scheduledDate ? formatWeekDateLabel(item.scheduledDate) : "—";
                  const dateClass =
                    item.scheduledDate && item.scheduledDate < todayStr
                      ? "is-overdue"
                      : item.scheduledDate === todayStr
                        ? "is-today"
                        : "";
                  return `
                    <tr class="tw-row" data-tw-action="open-discovery-item" data-backlog-id="${escapeHtml(item.id)}">
                      <td class="tw-col-disc-status">
                        <span class="discovery-status-pill tw-disc-pill" data-status="${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
                      </td>
                      <td class="tw-cell-title">
                        <div class="tw-disc-title">${escapeHtml(item.title || "Untitled item")}</div>
                        ${metaParts.length ? `<div class="tw-disc-meta">${escapeHtml(metaParts.join(" · "))}</div>` : ""}
                      </td>
                      <td class="tw-col-date ${dateClass}">${escapeHtml(dateLabel)}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;

  container.innerHTML = `
    <div class="tw-widget-header">
      <div class="tw-widget-title-wrap">
        <h2 class="tw-widget-title">Discovery Requiring Action</h2>
      </div>
      <div class="tw-widget-actions">
        <button type="button" class="tw-widget-link" data-tw-action="open-discovery">View all →</button>
      </div>
    </div>
    <div class="tw-widget-body">${bodyHtml}</div>
  `;
}

export function renderThisWeek() {
  const grid = document.getElementById("this-week-grid");
  const subtitle = document.getElementById("this-week-range-label");
  if (!grid) return;

  const week = getCurrentWeekBounds();
  const todayStr = getLocalDateStr(0);
  const query = ui.searchQuery || "";

  if (subtitle) {
    subtitle.textContent = `Week of ${week.label}`;
  }

  const todos = selectStarredP0Todos(store.todosState?.todos || [], query);
  const meetings = selectKeyMeetingsForWeek(store.notesState?.notes || [], week, query);
  const discoveryItems = selectActionableDiscovery(store.discoveryState?.backlog || [], query);

  grid.innerHTML = `
    <article class="tw-widget" id="tw-widget-todos"></article>
    <article class="tw-widget" id="tw-widget-meetings"></article>
    <article class="tw-widget" id="tw-widget-discovery"></article>
    ${RESERVED_SLOTS.map((slot, i) => `
      <article class="tw-widget tw-widget-reserved" aria-label="Reserved widget slot ${i + 4}">
        <div class="tw-reserved-inner">
          <span class="tw-reserved-label">${escapeHtml(slot.label)}</span>
          <span class="tw-reserved-sub">${escapeHtml(slot.sub)}</span>
        </div>
      </article>
    `).join("")}
  `;

  const todosEl = grid.querySelector("#tw-widget-todos");
  const meetingsEl = grid.querySelector("#tw-widget-meetings");
  const discoveryEl = grid.querySelector("#tw-widget-discovery");
  if (todosEl) renderTodosWidget(todosEl, todos, todayStr);
  if (meetingsEl) renderMeetingsWidget(meetingsEl, meetings, week, todayStr);
  if (discoveryEl) renderDiscoveryWidget(discoveryEl, discoveryItems, todayStr);
}

export function bindThisWeekEvents() {
  const grid = document.getElementById("this-week-grid");
  if (!grid) return;

  grid.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target.closest("[data-tw-action]") : null;
    if (!target) return;
    const action = target.getAttribute("data-tw-action");
    if (action === "open-todo") {
      const todoId = target.getAttribute("data-todo-id");
      if (todoId && thisWeekHooks.openTodoById) {
        thisWeekHooks.openTodoById(todoId);
      } else {
        thisWeekHooks.switchView?.("todos");
      }
    } else if (action === "open-todos") {
      thisWeekHooks.switchView?.("todos");
    } else if (action === "open-notes") {
      thisWeekHooks.switchView?.("notes");
    } else if (action === "open-note") {
      const noteId = target.getAttribute("data-note-id");
      if (noteId) thisWeekHooks.openNoteById?.(noteId);
    } else if (action === "open-discovery-item") {
      const backlogId = target.getAttribute("data-backlog-id");
      if (backlogId && thisWeekHooks.openDiscoveryItemById) {
        thisWeekHooks.openDiscoveryItemById(backlogId);
      } else {
        thisWeekHooks.switchView?.("discovery");
      }
    } else if (action === "open-discovery") {
      thisWeekHooks.switchView?.("discovery");
    }
  });
}
