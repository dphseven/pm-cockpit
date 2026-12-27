/**
 * @fileoverview Discovery Hub & Velocity Tracker (`discovery.json`):
 * weekly/quarterly cadence metrics, persona/type/problem/text filtering,
 * 70/30 Discovery Stream + Interview Backlog workspace, quick add/edit modals,
 * detail drawer, and Island Browser Gemini synthesis prompt bridge.
 *
 * Guidelines & Agent Considerations:
 * - Keep imports restricted to `../core/*` (never import from `ui/`, `integrations/`, or other `planes/`).
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 * - `persistDiscovery()` writes to `localStorage` (via `writeDomainStorage`), Folder Sync (`discovery.json`),
 *   and the local Python server helper (`PUT /data/discovery.json`) when available.
 */

import { commandClient } from "../core/commandClient.js";
import { searchLinkableProblems } from "../core/lineage.js";
import { renderPromptTemplate, resolvePromptTemplate } from "../core/prompts.js";
import { store, ui, saveViewPrefs } from "../core/state.js";
import { escapeHtml, getLocalDateStr, copyTextWithFeedback } from "../core/utils.js";
import { markdownToHtml, htmlToMarkdown } from "../core/markdown.js";
import { sanitizeTodoHtml, stripHtml, plainTextToHtml, attachRichTextBehaviors } from "../core/richText.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";

export const DISCOVERY_PERSONAS = ["PM", "Engineer", "Business Analyst", "Leader"];
export const DISCOVERY_TYPES = ["Interview", "Viability/Test", "Telemetry", "Support", "Competitive"];
export const PERSONA_RELEVANT_TYPES = new Set(["Interview", "Viability/Test", "Support"]);

function syncPersonaFieldVisibility(type, personaInput) {
  const group = personaInput?.closest(".form-group");
  if (group) {
    group.classList.toggle("hidden", !PERSONA_RELEVANT_TYPES.has(type));
  }
}
export const BACKLOG_STATUSES = [
  "New",
  "Needs Scheduling",
  "Scheduled",
  "Notes Captured",
  "Analyzed",
  "Deferred",
  "Canceled",
  "Declined",
];
export const TERMINAL_BACKLOG_STATUSES = new Set(["Analyzed", "Deferred", "Canceled", "Declined"]);
const LEGACY_BACKLOG_STATUS_MAP = {
  "Reached Out": "Needs Scheduling",
  Completed: "Analyzed",
  Cancelled: "Canceled",
};

function normalizeBacklogStatus(rawStatus) {
  const mapped = LEGACY_BACKLOG_STATUS_MAP[rawStatus] || rawStatus;
  return BACKLOG_STATUSES.includes(mapped) ? mapped : "New";
}
const BACKLOG_STATUS_DEBOUNCE_MS = 900;
const DEFAULT_WEEKLY_TARGET = 2;
const DEFAULT_QUARTERLY_TARGET = 25;

let discoveryHooks = {};
const pendingCompletedBacklogIds = new Set();
const pendingCompletedBacklogTimers = {};
const pendingBacklogStatusCommitTimers = {};

function scheduleCompletedBacklogHide(id) {
  if (!id) return;
  pendingCompletedBacklogIds.add(id);
  if (pendingCompletedBacklogTimers[id]) {
    clearTimeout(pendingCompletedBacklogTimers[id]);
  }
  pendingCompletedBacklogTimers[id] = setTimeout(() => {
    pendingCompletedBacklogIds.delete(id);
    delete pendingCompletedBacklogTimers[id];
    renderDiscovery();
  }, 1200);
}

function clearCompletedBacklogGrace(id) {
  if (!id) return;
  pendingCompletedBacklogIds.delete(id);
  if (pendingCompletedBacklogTimers[id]) {
    clearTimeout(pendingCompletedBacklogTimers[id]);
    delete pendingCompletedBacklogTimers[id];
  }
  if (pendingBacklogStatusCommitTimers[id]) {
    clearTimeout(pendingBacklogStatusCommitTimers[id]);
    delete pendingBacklogStatusCommitTimers[id];
  }
}

function scheduleBacklogStatusCommit(item) {
  if (!item?.id) return;
  const id = item.id;
  pendingCompletedBacklogIds.add(id);
  if (pendingBacklogStatusCommitTimers[id]) {
    clearTimeout(pendingBacklogStatusCommitTimers[id]);
  }
  pendingBacklogStatusCommitTimers[id] = setTimeout(async () => {
    delete pendingBacklogStatusCommitTimers[id];
    pendingCompletedBacklogIds.delete(id);
    await patchBacklogItem(item, { status: item.status });
    renderDiscovery();
  }, BACKLOG_STATUS_DEBOUNCE_MS);
}

export function registerDiscoveryHooks(hooks) {
  discoveryHooks = hooks || {};
}

function parseCsvTags(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeEntry(item) {
  const safe = item && typeof item === "object" ? item : {};
  const type = DISCOVERY_TYPES.includes(safe.type) ? safe.type : "Interview";
  const persona = DISCOVERY_PERSONAS.includes(safe.persona)
    ? safe.persona
    : PERSONA_RELEVANT_TYPES.has(type)
      ? "PM"
      : "";
  return {
    id: String(safe.id || `disc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim(),
    date: String(safe.date || getLocalDateStr(0)).slice(0, 10),
    persona,
    type,
    pm: String(safe.pm || "").trim(),
    summary: String(safe.summary || ""),
    rawNotes: String(safe.rawNotes || ""),
    rawHtml: safe.rawHtml ? sanitizeTodoHtml(String(safe.rawHtml)) : "",
    linkedProblems: Array.isArray(safe.linkedProblems)
      ? safe.linkedProblems.map((p) => String(p || "").trim()).filter(Boolean)
      : parseCsvTags(safe.linkedProblems),
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : parseCsvTags(safe.tags),
    backlogId: safe.backlogId ? String(safe.backlogId) : "",
    sourceNoteId: safe.sourceNoteId ? String(safe.sourceNoteId) : "",
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
  };
}

function normalizeBacklogItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  const type = DISCOVERY_TYPES.includes(safe.type) ? safe.type : "Interview";
  const persona = DISCOVERY_PERSONAS.includes(safe.persona)
    ? safe.persona
    : PERSONA_RELEVANT_TYPES.has(type)
      ? "PM"
      : "";
  return {
    id: String(safe.id || `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim(),
    topic: String(safe.topic || "").trim(),
    persona,
    type,
    pm: String(safe.pm || "").trim(),
    status: normalizeBacklogStatus(safe.status),
    statusNotes: String(safe.statusNotes || "").trim(),
    scheduledDate: String(safe.scheduledDate || "").slice(0, 10),
    notes: String(safe.notes || ""),
    linkedProblems: Array.isArray(safe.linkedProblems)
      ? safe.linkedProblems.map((p) => String(p || "").trim()).filter(Boolean)
      : parseCsvTags(safe.linkedProblems),
    discoveryId: safe.discoveryId ? String(safe.discoveryId) : "",
    noteId: safe.noteId ? String(safe.noteId) : "",
    createdAt: typeof safe.createdAt === "string" ? safe.createdAt : "",
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
  };
}

export function normalizeDiscoveryState(raw) {
  if (Array.isArray(raw)) {
    return {
      entries: raw.map(normalizeEntry),
      backlog: [],
    };
  }
  const safe = raw && typeof raw === "object" ? raw : {};
  return {
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
    entries: Array.isArray(safe.entries) ? safe.entries.map(normalizeEntry) : [],
    backlog: Array.isArray(safe.backlog) ? safe.backlog.map(normalizeBacklogItem) : [],
  };
}

export async function loadDiscovery() {
  try {
    const parsed = await commandClient.getCollection("discovery");
    if (parsed && typeof parsed === "object") {
      return normalizeDiscoveryState(parsed);
    }
  } catch (err) {
    console.warn("Could not load discovery collection, starting empty.", err);
  }
  return {
    updatedAt: "",
    entries: [],
    backlog: [],
  };
}

export async function hydrateDiscoveryFromServer() {
  try {
    const parsed = await commandClient.getCollection("discovery");
    if (!parsed || typeof parsed !== "object") return false;
    store.discoveryState = normalizeDiscoveryState(parsed);
    renderDiscovery();
    return true;
  } catch {
    return false;
  }
}

async function patchBacklogItem(item, patchFields) {
  const snapshot = { ...item };
  const expectedUpdatedAt = typeof item.updatedAt === "string" ? item.updatedAt : "";
  Object.assign(item, patchFields);
  try {
    const updated = await commandClient.patchItem("discovery.backlog", item.id, {
      ...patchFields,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      item.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    Object.assign(item, snapshot);
    renderDiscovery();
    return false;
  }
}

async function patchDiscoveryEntry(entry, patchFields) {
  const snapshot = { ...entry };
  const expectedUpdatedAt = typeof entry.updatedAt === "string" ? entry.updatedAt : "";
  Object.assign(entry, patchFields);
  try {
    const updated = await commandClient.patchItem("discovery.entries", entry.id, {
      ...patchFields,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      entry.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    Object.assign(entry, snapshot);
    renderDiscovery();
    return false;
  }
}

function parseLocalYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatDisplayDate(ymd) {
  const d = parseLocalYmd(ymd);
  if (!d) return ymd || "No date";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function computeDiscoveryMetrics(
  entries,
  weeklyTarget = DEFAULT_WEEKLY_TARGET,
  quarterlyTarget = DEFAULT_QUARTERLY_TARGET,
  refDate = new Date()
) {
  const list = Array.isArray(entries) ? entries : [];
  const target = Number(weeklyTarget) > 0 ? Number(weeklyTarget) : DEFAULT_WEEKLY_TARGET;
  const qTarget = Number(quarterlyTarget) > 0 ? Number(quarterlyTarget) : DEFAULT_QUARTERLY_TARGET;

  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const dayOfWeek = (today.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - dayOfWeek);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);

  const currentQuarter = Math.floor(today.getMonth() / 3) + 1;
  const currentYear = today.getFullYear();

  let weeklyCount = 0;
  let quarterCount = 0;

  for (const entry of list) {
    const d = parseLocalYmd(entry.date);
    if (!d) continue;
    if (d >= weekStart && d <= weekEnd) {
      weeklyCount += 1;
    }
    const q = Math.floor(d.getMonth() / 3) + 1;
    if (d.getFullYear() === currentYear && q === currentQuarter) {
      quarterCount += 1;
    }
  }

  return {
    weeklyCount,
    weeklyTarget: target,
    weeklyMet: weeklyCount >= target,
    quarterLabel: `Q${currentQuarter} ${currentYear}`,
    quarterCount,
    quarterlyTarget: qTarget,
    quarterlyMet: quarterCount >= qTarget,
    totalCount: list.length,
  };
}

export function getFilteredDiscoveryEntries() {
  const entries = store.discoveryState?.entries || [];
  const q = (ui.searchQuery || "").trim().toLowerCase();
  const persona = ui.discoveryPersonaFilter || "all";
  const type = ui.discoveryTypeFilter || "all";
  const problem = (ui.discoveryProblemFilter || "").trim().toLowerCase();

  return entries
    .filter((entry) => {
      if (persona !== "all" && entry.persona !== persona) return false;
      if (type !== "all" && entry.type !== type) return false;
      if (problem) {
        const hasProblem = (entry.linkedProblems || []).some((p) => p.toLowerCase() === problem);
        if (!hasProblem) return false;
      }
      if (q) {
        const hay = [
          entry.title,
          entry.summary,
          entry.rawNotes,
          entry.persona,
          entry.type,
          ...(entry.linkedProblems || []),
          ...(entry.tags || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateCmp = String(b.date || "").localeCompare(String(a.date || ""));
      if (dateCmp !== 0) return dateCmp;
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
}

export function buildGeminiStreamPrompt(entries, filters = {}) {
  const activeFilters = [];
  if (filters.persona && filters.persona !== "all") activeFilters.push(`Persona: ${filters.persona}`);
  if (filters.type && filters.type !== "all") activeFilters.push(`Type: ${filters.type}`);
  if (filters.problem) activeFilters.push(`Problem/Opportunity: ${filters.problem}`);
  if (filters.search) activeFilters.push(`Search: "${filters.search}"`);

  const filterLine = activeFilters.length ? activeFilters.join(" | ") : "All Discovery entries";
  const itemsBlock = entries.length
    ? entries
        .map((e, idx) => {
          const problems = (e.linkedProblems || []).length ? e.linkedProblems.join(", ") : "None";
          const meta = [e.date, e.persona, e.type].filter(Boolean).join(" · ");
          return [
            `${idx + 1}. **${e.title}** (${meta})`,
            `   - Linked Problems: ${problems}`,
            `   - Key Takeaways: ${e.summary || "(none)"}`,
          ].join("\n");
        })
        .join("\n\n")
    : "(No matching discovery entries currently visible.)";

  const template = resolvePromptTemplate("discovery-stream", store.promptsState?.templates);
  return renderPromptTemplate(template.body, {
    filters: filterLine,
    count: entries.length,
    items: itemsBlock,
  });
}

export function parseDiscoveryAnalysisPayloads(raw, entry) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { error: "Paste JSON analysis results first.", items: [], summary: "" };
  }
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { error: "Invalid JSON. Please check the pasted output.", items: [], summary: "" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Expected a JSON object with problems/opportunities.", items: [], summary: "" };
  }
  const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
  const problems = Array.isArray(parsed.problems) ? parsed.problems : [];
  const opportunities = Array.isArray(parsed.opportunities) ? parsed.opportunities : [];
  const validItems = [
    ...problems.map((p) => (p && typeof p === "object" ? { ...p, type: "Problem" } : null)),
    ...opportunities.map((o) => (o && typeof o === "object" ? { ...o, type: "Opportunity" } : null)),
  ].filter((item) => item && String(item.title || "").trim());

  if (!validItems.length && !summary) {
    return { error: "No valid problems or opportunities found in JSON.", items: [], summary: "" };
  }

  const items = validItems.map((item) => ({
    id: `prob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: String(item.title || "").trim(),
    summary: String(item.summary || "").trim(),
    type: item.type,
    origin: "Customer Discovery",
    source: entry?.title || "",
    status: "New",
    linkedDiscovery: [
      {
        discoveryId: entry?.id || "",
        relation: "supports",
        note: String(item.evidence || "").trim(),
      },
    ],
    tags: Array.isArray(item.tags)
      ? item.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [],
  }));

  return { error: null, items, summary };
}

export function buildGeminiEntryPrompt(entry) {
  const problems = (entry.linkedProblems || []).length ? entry.linkedProblems.join(", ") : "None";
  const tags = (entry.tags || []).length ? entry.tags.join(", ") : "None";
  const meta = `Date: ${entry.date}${entry.persona ? ` | Persona: ${entry.persona}` : ""} | Type: ${entry.type}`;
  const template = resolvePromptTemplate("discovery-entry", store.promptsState?.templates);
  return renderPromptTemplate(template.body, {
    title: entry.title,
    meta,
    linkedProblems: problems,
    tags,
    summary: entry.summary || "(none)",
    rawNotes: entry.rawNotes || "(none)",
  });
}

function renderPulseAndFilters(metrics) {
  const weeklyCountEl = document.getElementById("discovery-weekly-count");
  const weeklyTargetEl = document.getElementById("discovery-weekly-target");
  const weeklyStatusEl = document.getElementById("discovery-weekly-status");
  const weeklyProgressEl = document.getElementById("discovery-weekly-progress");
  const quarterLabelEl = document.getElementById("discovery-quarter-label");
  const quarterCountEl = document.getElementById("discovery-quarter-count");
  const quarterTargetEl = document.getElementById("discovery-quarter-target");
  const quarterStatusEl = document.getElementById("discovery-quarter-status");
  const quarterProgressEl = document.getElementById("discovery-quarter-progress");
  const totalCountEl = document.getElementById("discovery-total-count");
  const backlogSummaryEl = document.getElementById("discovery-backlog-summary");

  if (weeklyCountEl) weeklyCountEl.textContent = String(metrics.weeklyCount);
  if (weeklyTargetEl) weeklyTargetEl.textContent = `/ ${metrics.weeklyTarget} target`;
  if (weeklyStatusEl) {
    weeklyStatusEl.textContent = metrics.weeklyMet ? "Target met ✓" : "In progress";
    weeklyStatusEl.classList.toggle("met", metrics.weeklyMet);
  }
  if (weeklyProgressEl) {
    const pct = Math.min(100, Math.round((metrics.weeklyCount / metrics.weeklyTarget) * 100));
    weeklyProgressEl.style.width = `${pct}%`;
    weeklyProgressEl.classList.toggle("met", metrics.weeklyMet);
  }
  if (quarterLabelEl) quarterLabelEl.textContent = metrics.quarterLabel;
  if (quarterCountEl) quarterCountEl.textContent = String(metrics.quarterCount);
  if (quarterTargetEl) quarterTargetEl.textContent = `/ ${metrics.quarterlyTarget} target`;
  if (quarterStatusEl) {
    quarterStatusEl.textContent = metrics.quarterlyMet ? "Target met ✓" : "In progress";
    quarterStatusEl.classList.toggle("met", metrics.quarterlyMet);
  }
  if (quarterProgressEl) {
    const qPct = Math.min(100, Math.round((metrics.quarterCount / metrics.quarterlyTarget) * 100));
    quarterProgressEl.style.width = `${qPct}%`;
    quarterProgressEl.classList.toggle("met", metrics.quarterlyMet);
  }
  if (totalCountEl) totalCountEl.textContent = String(metrics.totalCount);

  const backlog = store.discoveryState?.backlog || [];
  const openBacklog = backlog.filter((b) => !TERMINAL_BACKLOG_STATUSES.has(b.status)).length;
  if (backlogSummaryEl) backlogSummaryEl.textContent = `${openBacklog} queued`;

  const backlogFilterEl = document.getElementById("discovery-backlog-status-filter");
  if (backlogFilterEl) {
    backlogFilterEl.value = ui.discoveryBacklogStatusFilter || "active";
  }

  const backlogPmFilterEl = document.getElementById("discovery-backlog-pm-filter");
  if (backlogPmFilterEl) {
    const uniquePms = Array.from(
      new Set(backlog.map((b) => String(b?.pm || "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    const hasUnassigned = backlog.some((b) => !String(b?.pm || "").trim());
    const validValues = new Set(["all", ...uniquePms, ...(hasUnassigned ? ["__unassigned__"] : [])]);
    if (!validValues.has(ui.discoveryBacklogPmFilter)) {
      ui.discoveryBacklogPmFilter = "all";
    }
    backlogPmFilterEl.innerHTML = [
      `<option value="all">All PMs</option>`,
      ...uniquePms.map((pm) => `<option value="${escapeHtml(pm)}">${escapeHtml(pm)}</option>`),
      ...(hasUnassigned ? [`<option value="__unassigned__">Unassigned</option>`] : []),
    ].join("");
    backlogPmFilterEl.value = ui.discoveryBacklogPmFilter || "all";
  }

  document.querySelectorAll("#discovery-persona-filters .pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.persona === (ui.discoveryPersonaFilter || "all"));
  });
  document.querySelectorAll("#discovery-type-filters .pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.type === (ui.discoveryTypeFilter || "all"));
  });

  const problemChip = document.getElementById("discovery-problem-filter-chip");
  const problemLabel = document.getElementById("discovery-problem-filter-label");
  if (problemChip && problemLabel) {
    const hasProb = Boolean(ui.discoveryProblemFilter);
    problemChip.classList.toggle("hidden", !hasProb);
    if (hasProb) problemLabel.textContent = `Problem: ${ui.discoveryProblemFilter}`;
  }

  const hasAnyFilter =
    (ui.discoveryPersonaFilter && ui.discoveryPersonaFilter !== "all") ||
    (ui.discoveryTypeFilter && ui.discoveryTypeFilter !== "all") ||
    Boolean(ui.discoveryProblemFilter) ||
    Boolean(ui.searchQuery);
  document.getElementById("btn-clear-discovery-filters")?.classList.toggle("hidden", !hasAnyFilter);
}

function renderDiscoveryStream(filteredEntries) {
  const listEl = document.getElementById("discovery-stream-list");
  const countEl = document.getElementById("discovery-stream-count");
  if (countEl) countEl.textContent = String(filteredEntries.length);
  if (!listEl) return;

  if (filteredEntries.length === 0) {
    listEl.innerHTML = `
      <div class="discovery-empty-state">
        <p><strong>No discovery insights match your current filters.</strong></p>
        <p class="muted">Click <strong>+ Log Discovery</strong> or clear filters to see all entries.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filteredEntries
    .map((entry) => {
      const problemsHtml = (entry.linkedProblems || [])
        .map((prob) => {
          const isActive =
            ui.discoveryProblemFilter &&
            ui.discoveryProblemFilter.toLowerCase() === prob.toLowerCase();
          return `<button type="button" class="discovery-problem-chip${isActive ? " active" : ""}" data-problem="${escapeHtml(prob)}">${escapeHtml(prob)}</button>`;
        })
        .join("");
      const tagsHtml = (entry.tags || [])
        .map((t) => `<span class="discovery-tag-chip">#${escapeHtml(t)}</span>`)
        .join("");

      return `
        <article class="discovery-card" data-discovery-id="${escapeHtml(entry.id)}" tabindex="0">
          <div class="discovery-card-top">
            <h4 class="discovery-card-title">${escapeHtml(entry.title)}</h4>
            <span class="discovery-card-date">${escapeHtml(formatDisplayDate(entry.date))}</span>
          </div>
          <div class="discovery-badges-row">
            ${entry.persona ? `<span class="discovery-badge discovery-badge-persona">${escapeHtml(entry.persona)}</span>` : ""}
            <span class="discovery-badge discovery-badge-type">${escapeHtml(entry.type)}</span>
            ${entry.pm ? `<span class="discovery-badge discovery-badge-pm" title="Attached PM">PM: ${escapeHtml(entry.pm)}</span>` : ""}
            ${tagsHtml}
          </div>
          ${entry.summary ? `<p class="discovery-card-summary">${escapeHtml(entry.summary)}</p>` : ""}
          ${problemsHtml ? `<div class="discovery-chips-row">${problemsHtml}</div>` : ""}
        </article>
      `;
    })
    .join("");
}

export function getFilteredBacklogItems(
  backlogList,
  statusFilter = "active",
  pendingIds = new Set(),
  pmFilter = "all"
) {
  const list = Array.isArray(backlogList) ? [...backlogList] : [];
  let filtered;
  if (statusFilter === "all") {
    filtered = list;
  } else if (statusFilter === "active") {
    filtered = list.filter(
      (item) => !TERMINAL_BACKLOG_STATUSES.has(item.status) || pendingIds.has(item.id)
    );
  } else {
    filtered = list.filter((item) => item.status === statusFilter || pendingIds.has(item.id));
  }

  if (pmFilter === "__unassigned__") {
    return filtered.filter((item) => !String(item?.pm || "").trim());
  }
  if (pmFilter && pmFilter !== "all") {
    return filtered.filter((item) => String(item?.pm || "").trim() === pmFilter);
  }
  return filtered;
}

function renderInterviewBacklog() {
  const listEl = document.getElementById("discovery-backlog-list");
  const countEl = document.getElementById("discovery-backlog-count");
  const allBacklog = store.discoveryState?.backlog || [];
  const statusFilter = ui.discoveryBacklogStatusFilter || "active";
  const pmFilter = ui.discoveryBacklogPmFilter || "all";
  const backlog = getFilteredBacklogItems(allBacklog, statusFilter, pendingCompletedBacklogIds, pmFilter);
  if (countEl) countEl.textContent = String(backlog.length);
  if (!listEl) return;

  if (backlog.length === 0) {
    listEl.innerHTML =
      allBacklog.length > 0
        ? `
      <div class="discovery-empty-state">
        <p>No sessions match this status.</p>
        <p class="muted">Change the status filter above or add a new session.</p>
      </div>
    `
        : `
      <div class="discovery-empty-state">
        <p>No upcoming sessions.</p>
        <p class="muted">Add upcoming customer interviews with <strong>+ Session</strong>.</p>
      </div>
    `;
    return;
  }

  const rank = {
    New: 0,
    "Needs Scheduling": 1,
    Scheduled: 2,
    "Notes Captured": 3,
    Deferred: 4,
    Analyzed: 5,
    Canceled: 6,
    Declined: 7,
  };
  backlog.sort((a, b) => {
    const r = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
    if (r !== 0) return r;
    const da = a.scheduledDate || "9999-99-99";
    const db = b.scheduledDate || "9999-99-99";
    return da.localeCompare(db);
  });

  listEl.innerHTML = backlog
    .map((item) => {
      const isDone = item.status === "Analyzed";
      const isTerminal = TERMINAL_BACKLOG_STATUSES.has(item.status);
      const hasLinkedNote = Boolean(item.noteId && discoveryHooks.hasNoteById?.(item.noteId));
      return `
        <div class="discovery-backlog-card${isDone ? " is-completed" : ""}${isTerminal ? " is-terminal" : ""}" data-backlog-id="${escapeHtml(item.id)}">
          <div class="discovery-backlog-top">
            <span class="discovery-backlog-title">${escapeHtml(item.title)}</span>
            <button type="button" class="btn btn-xs btn-ghost" data-backlog-action="delete" title="Remove session">✕</button>
          </div>
          ${item.topic ? `<div class="discovery-backlog-topic">${escapeHtml(item.topic)}</div>` : ""}
          ${item.pm ? `<div class="discovery-backlog-pm">PM: ${escapeHtml(item.pm)}</div>` : ""}
          <div class="discovery-backlog-status-row">
            <button
              type="button"
              class="discovery-status-pill"
              data-backlog-action="cycle-status"
              data-status="${escapeHtml(item.status)}"
              title="Click to cycle status (pauses briefly before saving)"
            >
              <span class="discovery-status-dot"></span>
              <span class="discovery-status-label">${escapeHtml(item.status)}</span>
            </button>
            ${item.scheduledDate ? `<span class="discovery-backlog-date">${escapeHtml(formatDisplayDate(item.scheduledDate))}</span>` : ""}
          </div>
          ${item.statusNotes ? `<div class="discovery-backlog-status-notes">${escapeHtml(item.statusNotes)}</div>` : ""}
          <div class="discovery-backlog-actions">
            <div class="discovery-backlog-btn-group">
              <button type="button" class="btn btn-xs btn-ghost" data-backlog-action="prep-note" title="${hasLinkedNote ? "Open linked interview note" : "Create prep note on scheduled date"}">
                ${hasLinkedNote ? "Open Note" : "Prep Note"}
              </button>
              <button type="button" class="btn btn-xs btn-secondary" data-backlog-action="log">
                ${isDone ? "Log Again" : "Log Discovery"}
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

export function renderDiscovery() {
  const entries = store.discoveryState?.entries || [];
  const metrics = computeDiscoveryMetrics(
    entries,
    ui.discoveryWeeklyTarget,
    ui.discoveryQuarterlyTarget
  );
  renderPulseAndFilters(metrics);
  const filtered = getFilteredDiscoveryEntries();
  renderDiscoveryStream(filtered);
  renderInterviewBacklog();
}

function formatRawNotesForDisplay(rawNotes, rawHtml) {
  const safeHtml = rawHtml ? sanitizeTodoHtml(rawHtml) : "";
  if (safeHtml.includes("<img")) return safeHtml;
  const fromMarkdown = markdownToHtml(rawNotes);
  if (fromMarkdown) return fromMarkdown;
  return safeHtml;
}

export function getLinkedProblemsAndIdeasForDiscovery(entry, problems = [], ideas = []) {
  if (!entry || !entry.id) return { matchedProblems: [], unmatchedProblemTags: [], linkedIdeas: [] };
  const problemList = Array.isArray(problems) ? problems : [];
  const ideaList = Array.isArray(ideas) ? ideas : [];

  const matchedMap = new Map();
  for (const p of problemList) {
    if (!p || !p.id) continue;
    const discLink = (p.linkedDiscovery || []).find((l) => l.discoveryId === entry.id);
    if (discLink) {
      matchedMap.set(p.id, { problem: p, relation: discLink.relation || "supports", note: discLink.note || "" });
    }
  }

  const unmatchedProblemTags = [];
  for (const rawTag of entry.linkedProblems || []) {
    const tagLower = String(rawTag || "").trim().toLowerCase();
    if (!tagLower) continue;
    const match = problemList.find(
      (p) =>
        p &&
        p.id &&
        (String(p.id).toLowerCase() === tagLower || String(p.title || "").trim().toLowerCase() === tagLower)
    );
    if (match) {
      if (!matchedMap.has(match.id)) {
        matchedMap.set(match.id, { problem: match, relation: "", note: "" });
      }
    } else {
      unmatchedProblemTags.push(rawTag);
    }
  }

  const matchedProblemIds = new Set(matchedMap.keys());
  const linkedIdeas = matchedProblemIds.size
    ? ideaList.filter(
        (idea) =>
          Array.isArray(idea?.problemIds) &&
          idea.problemIds.some((pid) => matchedProblemIds.has(pid))
      )
    : [];

  return {
    matchedProblems: Array.from(matchedMap.values()),
    unmatchedProblemTags,
    linkedIdeas,
  };
}

export function isDiscoveryEntryAnalyzed(entry, backlog = [], problems = []) {
  if (!entry || !entry.id) return false;
  const linkedBacklog = (Array.isArray(backlog) ? backlog : []).find(
    (b) => b && ((entry.backlogId && b.id === entry.backlogId) || b.discoveryId === entry.id)
  );
  if (linkedBacklog?.status === "Analyzed") return true;
  return (Array.isArray(problems) ? problems : []).some(
    (p) =>
      p &&
      Array.isArray(p.linkedDiscovery) &&
      p.linkedDiscovery.some((l) => l && l.discoveryId === entry.id)
  );
}

function syncDiscoveryDetailAnalysisVisibility(entry) {
  const analysisWrap = document.getElementById("discovery-detail-analysis-wrap");
  if (!analysisWrap) return;
  const analyzed = isDiscoveryEntryAnalyzed(
    entry,
    store.discoveryState?.backlog || [],
    store.problemsState?.problems || []
  );
  analysisWrap.classList.toggle("hidden", analyzed);
}

function renderDiscoveryDetailLinks(entry) {
  const problemsWrap = document.getElementById("discovery-detail-problems-wrap");
  const problemsEl = document.getElementById("discovery-detail-problems");
  const ideasWrap = document.getElementById("discovery-detail-ideas-wrap");
  const ideasEl = document.getElementById("discovery-detail-ideas");

  const { matchedProblems, unmatchedProblemTags, linkedIdeas } =
    getLinkedProblemsAndIdeasForDiscovery(
      entry,
      store.problemsState?.problems || [],
      store.ideasState?.ideas || []
    );

  if (problemsWrap && problemsEl) {
    const hasAnyProblems = matchedProblems.length > 0 || unmatchedProblemTags.length > 0;
    problemsWrap.classList.toggle("hidden", !hasAnyProblems);
    const problemCardsHtml = matchedProblems
      .map(({ problem, relation, note }) => {
        const isContradicts = relation === "contradicts";
        const relationBadge = relation
          ? `<span class="opp-ev-pill ${isContradicts ? "is-contradicts" : "is-supports"}">${
              isContradicts ? "▼ Contradicts" : "▲ Supports"
            }</span>`
          : `<span class="tag">${escapeHtml(problem.type || "Problem")} · ${escapeHtml(problem.status || "New")}</span>`;
        return `
          <div class="opp-evidence-card ${isContradicts ? "is-contradicts" : ""}" style="width: 100%;">
            <div class="opp-evidence-top">
              ${relationBadge}
              <button type="button" class="opp-disc-jump-btn" data-open-problem-id="${escapeHtml(problem.id)}" title="Open in Problems & Opportunities">
                ${escapeHtml(problem.title || "Untitled")} ↗
              </button>
            </div>
            ${note ? `<p class="opp-evidence-note">${escapeHtml(note)}</p>` : ""}
          </div>
        `;
      })
      .join("");
    const tagChipsHtml = unmatchedProblemTags
      .map((p) => `<button type="button" class="discovery-problem-chip" data-problem="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
      .join("");
    problemsEl.innerHTML = `${problemCardsHtml}${tagChipsHtml}`;
  }

  if (ideasWrap && ideasEl) {
    ideasWrap.classList.toggle("hidden", linkedIdeas.length === 0);
    ideasEl.innerHTML = linkedIdeas
      .map(
        (idea) => `
          <div class="opp-idea-card">
            <div class="opp-evidence-top">
              <span class="tag">${escapeHtml(idea.status || "New")}</span>
              <button type="button" class="opp-disc-jump-btn" data-open-idea-id="${escapeHtml(idea.id)}" title="Open in Solutions">
                ${escapeHtml(idea.title || "Untitled Solution")} ↗
              </button>
            </div>
            ${idea.description ? `<div class="opp-evidence-note">${sanitizeTodoHtml(plainTextToHtml(idea.description))}</div>` : ""}
          </div>
        `
      )
      .join("");
  }
}

export function openDiscoveryDetail(id) {
  const entry = (store.discoveryState?.entries || []).find((e) => e.id === id);
  if (!entry) return;
  ui.selectedDiscoveryId = entry.id;

  const modal = document.getElementById("discovery-detail-modal");
  const titleEl = document.getElementById("discovery-detail-title");
  const badgesEl = document.getElementById("discovery-detail-badges");
  const metaEl = document.getElementById("discovery-detail-meta");
  const summaryEl = document.getElementById("discovery-detail-summary");
  const tagsWrap = document.getElementById("discovery-detail-tags-wrap");
  const tagsEl = document.getElementById("discovery-detail-tags");
  const rawEl = document.getElementById("discovery-detail-raw");

  if (titleEl) titleEl.textContent = entry.title;
  if (badgesEl) {
    badgesEl.innerHTML = `
      ${entry.persona ? `<span class="discovery-badge discovery-badge-persona">${escapeHtml(entry.persona)}</span>` : ""}
      <span class="discovery-badge discovery-badge-type">${escapeHtml(entry.type)}</span>
      ${entry.pm ? `<span class="discovery-badge discovery-badge-pm" title="Attached PM">PM: ${escapeHtml(entry.pm)}</span>` : ""}
    `;
  }
  if (metaEl) metaEl.textContent = `Logged ${formatDisplayDate(entry.date)}`;
  if (summaryEl) summaryEl.textContent = entry.summary || "No summary provided.";

  renderDiscoveryDetailLinks(entry);
  syncDiscoveryDetailAnalysisVisibility(entry);

  const tags = entry.tags || [];
  if (tagsWrap && tagsEl) {
    tagsWrap.classList.toggle("hidden", tags.length === 0);
    tagsEl.innerHTML = tags.map((t) => `<span class="discovery-tag-chip">#${escapeHtml(t)}</span>`).join("");
  }

  if (rawEl) {
    rawEl.innerHTML = formatRawNotesForDisplay(entry.rawNotes, entry.rawHtml) || "<p>No raw notes recorded.</p>";
  }
  modal?.classList.remove("hidden");
}

export function openDiscoveryModal(prefill = null) {
  const modal = document.getElementById("discovery-edit-modal");
  const heading = document.getElementById("discovery-edit-modal-title");
  const idInput = document.getElementById("discovery-form-id");
  const backlogIdInput = document.getElementById("discovery-form-backlog-id");
  const sourceNoteIdInput = document.getElementById("discovery-form-source-note-id");
  const titleInput = document.getElementById("discovery-form-title");
  const dateInput = document.getElementById("discovery-form-date");
  const personaInput = document.getElementById("discovery-form-persona");
  const typeInput = document.getElementById("discovery-form-type");
  const summaryInput = document.getElementById("discovery-form-summary");
  const problemsInput = document.getElementById("discovery-form-problems");
  const pmInput = document.getElementById("discovery-form-pm");
  const tagsInput = document.getElementById("discovery-form-tags");
  const rawInput = document.getElementById("discovery-form-raw");
  const errEl = document.getElementById("discovery-form-error");

  const isEdit = Boolean(prefill && prefill.id);
  if (heading) heading.textContent = isEdit ? "Edit Discovery" : "Log Discovery";
  if (idInput) idInput.value = isEdit ? prefill.id : "";
  if (backlogIdInput) backlogIdInput.value = prefill?.backlogId || "";
  if (sourceNoteIdInput) sourceNoteIdInput.value = prefill?.sourceNoteId || "";
  if (titleInput) titleInput.value = prefill?.title || "";
  if (dateInput) dateInput.value = prefill?.date || getLocalDateStr(0);
  const resolvedType = DISCOVERY_TYPES.includes(prefill?.type) ? prefill.type : "Interview";
  if (personaInput) personaInput.value = DISCOVERY_PERSONAS.includes(prefill?.persona) ? prefill.persona : "PM";
  if (typeInput) typeInput.value = resolvedType;
  syncPersonaFieldVisibility(resolvedType, personaInput);
  if (summaryInput) summaryInput.value = prefill?.summary || "";
  if (problemsInput) {
    problemsInput.value = Array.isArray(prefill?.linkedProblems)
      ? prefill.linkedProblems.join(", ")
      : prefill?.linkedProblems || "";
  }
  if (pmInput) {
    const prefillPm = typeof prefill?.pm === "string" ? prefill.pm.trim() : "";
    pmInput.value = isEdit ? prefillPm : prefillPm || store.profileState?.name || "";
  }
  if (tagsInput) {
    tagsInput.value = Array.isArray(prefill?.tags) ? prefill.tags.join(", ") : prefill?.tags || "";
  }
  if (rawInput) {
    rawInput.innerHTML = formatRawNotesForDisplay(prefill?.rawNotes, prefill?.rawHtml);
  }
  const backlogGroup = document.getElementById("discovery-form-backlog-group");
  const backlogSelect = document.getElementById("discovery-form-backlog-select");
  if (backlogGroup && backlogSelect) {
    const unloggedBacklog = !isEdit && !prefill?.backlogId
      ? (store.discoveryState?.backlog || []).filter((b) => b.status !== "Analyzed" && !b.discoveryId)
      : [];
    if (unloggedBacklog.length > 0) {
      backlogSelect.innerHTML =
        '<option value="">None (standalone discovery)</option>' +
        unloggedBacklog
          .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title || "Untitled")}${b.topic ? ` — ${escapeHtml(b.topic)}` : ""}</option>`)
          .join("");
      backlogSelect.value = "";
      backlogGroup.classList.remove("hidden");
    } else {
      backlogSelect.innerHTML = '<option value="">None (standalone discovery)</option>';
      backlogSelect.value = "";
      backlogGroup.classList.add("hidden");
    }
  }
  if (errEl) errEl.textContent = "";

  modal?.classList.remove("hidden");
  titleInput?.focus();
}

let backlogModalLinkedProblems = [];

function renderBacklogProblemChips() {
  const chipsEl = document.getElementById("backlog-form-problems-chips");
  if (!chipsEl) return;
  const problemTitleMap = new Map(
    (store.problemsState?.problems || []).map((p) => [p.id, p.title || p.id])
  );
  chipsEl.innerHTML = backlogModalLinkedProblems.length
    ? backlogModalLinkedProblems
        .map(
          (pid) => `
        <span class="idea-problem-chip">
          ${escapeHtml(problemTitleMap.get(pid) || pid)}
          <button type="button" class="idea-chip-remove" data-remove-backlog-problem="${escapeHtml(pid)}" title="Unlink problem" aria-label="Unlink problem">✕</button>
        </span>`
        )
        .join("")
    : "";
  chipsEl.classList.toggle("hidden", backlogModalLinkedProblems.length === 0);
}

function renderBacklogProblemSuggestions(query = "") {
  const box = document.getElementById("backlog-problem-suggestions");
  if (!box) return;
  const matches = searchLinkableProblems(
    store.problemsState?.problems || [],
    query,
    backlogModalLinkedProblems
  );
  if (!matches.length) {
    const allCount = (store.problemsState?.problems || []).length;
    box.innerHTML = `<div class="idea-problem-suggestion-empty">${
      allCount === 0
        ? "No Problems or Opportunities yet."
        : "No matching unlinked Problems or Opportunities."
    }</div>`;
    return;
  }
  box.innerHTML = matches
    .map(
      (p) => `
      <button type="button" class="idea-problem-suggestion" data-link-backlog-problem="${escapeHtml(p.id)}" role="option">
        <span class="idea-problem-suggestion-title">${escapeHtml(p.title || "Untitled")}</span>
      </button>`
    )
    .join("");
}

export function openBacklogModal(item = null) {
  const modal = document.getElementById("discovery-backlog-modal");
  const heading = document.getElementById("discovery-backlog-modal-title");
  const idInput = document.getElementById("backlog-form-id");
  const titleInput = document.getElementById("backlog-form-title");
  const personaInput = document.getElementById("backlog-form-persona");
  const topicInput = document.getElementById("backlog-form-topic");
  const typeInput = document.getElementById("backlog-form-type");
  const statusInput = document.getElementById("backlog-form-status");
  const statusNotesInput = document.getElementById("backlog-form-status-notes");
  const dateInput = document.getElementById("backlog-form-date");
  const pmInput = document.getElementById("backlog-form-pm");
  const problemSearchInput = document.getElementById("backlog-form-problem-search");
  const suggestionsEl = document.getElementById("backlog-problem-suggestions");
  const notesInput = document.getElementById("backlog-form-notes");

  const isEdit = Boolean(item && item.id);
  if (heading) heading.textContent = isEdit ? "Edit Interview Session" : "Add Interview Session";
  if (idInput) idInput.value = isEdit ? item.id : "";
  if (titleInput) titleInput.value = item?.title || "";
  const resolvedType = DISCOVERY_TYPES.includes(item?.type) ? item.type : "Interview";
  if (personaInput) personaInput.value = DISCOVERY_PERSONAS.includes(item?.persona) ? item.persona : "PM";
  if (topicInput) topicInput.value = item?.topic || "";
  if (typeInput) typeInput.value = resolvedType;
  syncPersonaFieldVisibility(resolvedType, personaInput);
  if (statusInput) statusInput.value = normalizeBacklogStatus(item?.status);
  if (statusNotesInput) statusNotesInput.value = item?.statusNotes || "";
  if (dateInput) dateInput.value = item?.scheduledDate || getLocalDateStr(0);
  if (pmInput) {
    const itemPm = typeof item?.pm === "string" ? item.pm.trim() : "";
    pmInput.value = isEdit ? itemPm : itemPm || store.profileState?.name || "";
  }
  backlogModalLinkedProblems = Array.isArray(item?.linkedProblems) ? [...item.linkedProblems] : [];
  if (problemSearchInput) problemSearchInput.value = "";
  suggestionsEl?.classList.add("hidden");
  renderBacklogProblemChips();
  if (notesInput) notesInput.innerHTML = sanitizeTodoHtml(plainTextToHtml(item?.notes || ""));

  modal?.classList.remove("hidden");
  titleInput?.focus();
}

export function openDiscoveryFromNote({ note, text, html }) {
  if (!note) return;
  discoveryHooks.switchToDiscovery?.();
  const backlog = store.discoveryState?.backlog || [];
  const linkedBacklog = backlog.find((b) => b.id === note.backlogId || b.noteId === note.id) || null;
  if (linkedBacklog && linkedBacklog.status !== "Notes Captured" && linkedBacklog.status !== "Analyzed") {
    void patchBacklogItem(linkedBacklog, { status: "Notes Captured" }).then(() => renderDiscovery());
  }
  const cleanTitle = linkedBacklog
    ? linkedBacklog.topic
      ? `${linkedBacklog.title} — ${linkedBacklog.topic}`
      : linkedBacklog.title
    : String(note.title || "").replace(/^Interview:\s*/i, "");

  openDiscoveryModal({
    title: cleanTitle,
    date: note.date || getLocalDateStr(0),
    persona: linkedBacklog?.persona || "PM",
    type: linkedBacklog?.type || "Interview",
    pm: linkedBacklog?.pm || "",
    linkedProblems: linkedBacklog?.linkedProblems || [],
    rawNotes: text || "",
    rawHtml: html || "",
    backlogId: linkedBacklog?.id || "",
    sourceNoteId: note.id,
  });
}

export function highlightBacklogItemById(backlogId) {
  if (!backlogId) return false;
  const allBacklog = store.discoveryState?.backlog || [];
  const item = allBacklog.find((b) => b.id === backlogId);
  if (!item) return false;

  const statusFilter = ui.discoveryBacklogStatusFilter || "active";
  const pmFilter = ui.discoveryBacklogPmFilter || "all";

  if (
    !getFilteredBacklogItems(allBacklog, statusFilter, pendingCompletedBacklogIds, pmFilter).some(
      (b) => b.id === backlogId,
    )
  ) {
    if (
      !getFilteredBacklogItems(allBacklog, statusFilter, pendingCompletedBacklogIds, "all").some(
        (b) => b.id === backlogId,
      )
    ) {
      ui.discoveryBacklogStatusFilter = TERMINAL_BACKLOG_STATUSES.has(item.status)
        ? "all"
        : "active";
    }
    if (
      !getFilteredBacklogItems(
        allBacklog,
        ui.discoveryBacklogStatusFilter || "active",
        pendingCompletedBacklogIds,
        pmFilter,
      ).some((b) => b.id === backlogId)
    ) {
      ui.discoveryBacklogPmFilter = "all";
    }
  }

  renderDiscovery();

  const listEl = document.getElementById("discovery-backlog-list");
  if (!listEl) return false;
  const card = Array.from(listEl.querySelectorAll(".discovery-backlog-card[data-backlog-id]")).find(
    (el) => el.dataset.backlogId === backlogId,
  );
  if (!card) return false;

  card.scrollIntoView?.({ block: "center", behavior: "smooth" });
  card.classList.remove("discovery-backlog-highlight");
  void card.offsetWidth;
  card.classList.add("discovery-backlog-highlight");
  card.addEventListener(
    "animationend",
    () => card.classList.remove("discovery-backlog-highlight"),
    { once: true },
  );
  return true;
}

export function openDiscoveryById(discoveryId) {
  if (!discoveryId) return;
  const exists = (store.discoveryState?.entries || []).some((e) => e.id === discoveryId);
  if (!exists) return;
  discoveryHooks.switchToDiscovery?.();
  openDiscoveryDetail(discoveryId);
}

export function openGoalModal(period) {
  const isQuarterly = period === "quarterly";
  const modal = document.getElementById("discovery-goal-modal");
  const titleEl = document.getElementById("discovery-goal-modal-title");
  const periodInput = document.getElementById("discovery-goal-period");
  const labelEl = document.getElementById("discovery-goal-label");
  const valueInput = document.getElementById("discovery-goal-value");

  const quarterLabel = document.getElementById("discovery-quarter-label")?.textContent || "This Quarter";
  if (titleEl) {
    titleEl.textContent = isQuarterly ? `Set ${quarterLabel} Goal` : "Set Weekly Discovery Goal";
  }
  if (periodInput) periodInput.value = isQuarterly ? "quarterly" : "weekly";
  if (labelEl) {
    labelEl.textContent = isQuarterly
      ? `Target discovery sessions for ${quarterLabel}`
      : "Target discovery sessions per week";
  }
  if (valueInput) {
    const current = isQuarterly
      ? ui.discoveryQuarterlyTarget || DEFAULT_QUARTERLY_TARGET
      : ui.discoveryWeeklyTarget || DEFAULT_WEEKLY_TARGET;
    valueInput.value = String(current);
  }
  modal?.classList.remove("hidden");
  valueInput?.focus();
  valueInput?.select();
}

export function closeDiscoveryModals() {
  document.getElementById("discovery-detail-modal")?.classList.add("hidden");
  document.getElementById("discovery-edit-modal")?.classList.add("hidden");
  document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
  document.getElementById("delete-discovery-modal")?.classList.add("hidden");
  document.getElementById("discovery-goal-modal")?.classList.add("hidden");
}

export function bindDiscoveryEvents() {
  const bindMetricGoalTrigger = (elId, period) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.addEventListener("click", () => openGoalModal(period));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openGoalModal(period);
      }
    });
  };
  bindMetricGoalTrigger("discovery-weekly-card", "weekly");
  bindMetricGoalTrigger("discovery-quarter-card", "quarterly");

  const closeGoalModal = () => {
    document.getElementById("discovery-goal-modal")?.classList.add("hidden");
  };
  document.getElementById("btn-close-discovery-goal")?.addEventListener("click", closeGoalModal);
  document.getElementById("btn-cancel-discovery-goal")?.addEventListener("click", closeGoalModal);
  document.getElementById("discovery-goal-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "discovery-goal-modal") closeGoalModal();
  });
  document.getElementById("discovery-goal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const period = document.getElementById("discovery-goal-period")?.value;
    const val = parseInt(document.getElementById("discovery-goal-value")?.value || "", 10);
    if (!Number.isFinite(val) || val < 1) return;
    const prevWeekly = ui.discoveryWeeklyTarget;
    const prevQuarterly = ui.discoveryQuarterlyTarget;
    if (period === "quarterly") {
      ui.discoveryQuarterlyTarget = val;
    } else {
      ui.discoveryWeeklyTarget = val;
    }
    closeGoalModal();
    try {
      const updated = await saveViewPrefs();
      if (!updated) {
        ui.discoveryWeeklyTarget = prevWeekly;
        ui.discoveryQuarterlyTarget = prevQuarterly;
      }
    } catch {
      ui.discoveryWeeklyTarget = prevWeekly;
      ui.discoveryQuarterlyTarget = prevQuarterly;
    }
    renderDiscovery();
  });

  document.getElementById("discovery-persona-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-persona]");
    if (!btn) return;
    ui.discoveryPersonaFilter = btn.dataset.persona || "all";
    renderDiscovery();
  });

  document.getElementById("discovery-type-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-type]");
    if (!btn) return;
    ui.discoveryTypeFilter = btn.dataset.type || "all";
    renderDiscovery();
  });

  document.getElementById("btn-clear-discovery-problem")?.addEventListener("click", () => {
    ui.discoveryProblemFilter = "";
    renderDiscovery();
  });

  document.getElementById("btn-clear-discovery-filters")?.addEventListener("click", () => {
    ui.discoveryPersonaFilter = "all";
    ui.discoveryTypeFilter = "all";
    ui.discoveryProblemFilter = "";
    ui.searchQuery = "";
    const searchInput = document.getElementById("intent-search");
    if (searchInput) searchInput.value = "";
    renderDiscovery();
  });

  document.getElementById("btn-add-discovery")?.addEventListener("click", () => openDiscoveryModal());
  document.getElementById("btn-add-backlog")?.addEventListener("click", () => openBacklogModal());

  document.getElementById("btn-copy-gemini-stream")?.addEventListener("click", (e) => {
    const filtered = getFilteredDiscoveryEntries();
    const prompt = buildGeminiStreamPrompt(filtered, {
      persona: ui.discoveryPersonaFilter,
      type: ui.discoveryTypeFilter,
      problem: ui.discoveryProblemFilter,
      search: ui.searchQuery,
    });
    copyTextWithFeedback(prompt, e.currentTarget);
  });

  document.getElementById("btn-copy-gemini-detail")?.addEventListener("click", (e) => {
    const entry = (store.discoveryState?.entries || []).find((x) => x.id === ui.selectedDiscoveryId);
    if (!entry) return;
    copyTextWithFeedback(buildGeminiEntryPrompt(entry), e.currentTarget);
    window.open("https://gemini.google.com/app", "_blank", "noopener,noreferrer");
  });

  document.getElementById("btn-ingest-analysis-data")?.addEventListener("click", async () => {
    const entry = (store.discoveryState?.entries || []).find((x) => x.id === ui.selectedDiscoveryId);
    const inputEl = document.getElementById("discovery-analyzed-results");
    const statusEl = document.getElementById("discovery-ingest-status");
    if (!entry || !inputEl) return;
    const { error, items, summary } = parseDiscoveryAnalysisPayloads(inputEl.value, entry);
    if (error) {
      if (statusEl) statusEl.textContent = error;
      return;
    }

    let createdProblems = 0;
    let createdOpportunities = 0;
    for (const payload of items) {
      const created = await commandClient.createItem("problems", payload);
      if (store.problemsState?.problems) {
        store.problemsState.problems.unshift(created);
      }
      if (payload.type === "Problem") createdProblems += 1;
      else createdOpportunities += 1;
    }

    let summarySaved = false;
    if (summary && !String(entry.summary || "").trim()) {
      summarySaved = await patchDiscoveryEntry(entry, { summary });
      if (summarySaved) {
        const summaryEl = document.getElementById("discovery-detail-summary");
        if (summaryEl) summaryEl.textContent = entry.summary;
        renderDiscovery();
      }
    }

    inputEl.value = "";
    renderDiscoveryDetailLinks(entry);
    const linkedBacklog = (store.discoveryState?.backlog || []).find(
      (b) => (entry.backlogId && b.id === entry.backlogId) || b.discoveryId === entry.id
    );
    if (linkedBacklog && linkedBacklog.status !== "Analyzed") {
      await patchBacklogItem(linkedBacklog, { status: "Analyzed", discoveryId: entry.id });
      pendingCompletedBacklogIds.add(linkedBacklog.id);
      renderDiscovery();
      scheduleCompletedBacklogHide(linkedBacklog.id);
    }
    syncDiscoveryDetailAnalysisVisibility(entry);
    if (statusEl) {
      const summaryNote = summarySaved ? " + Key Takeaways" : "";
      statusEl.textContent = `Ingested ${createdProblems} problem(s) and ${createdOpportunities} opportunity(ies)${summaryNote} ✓`;
    }
    discoveryHooks.onProblemsUpdated?.();
  });

  document.getElementById("discovery-stream-list")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".discovery-problem-chip");
    if (chip) {
      e.stopPropagation();
      const prob = chip.dataset.problem || "";
      ui.discoveryProblemFilter =
        ui.discoveryProblemFilter.toLowerCase() === prob.toLowerCase() ? "" : prob;
      renderDiscovery();
      return;
    }
    const card = e.target.closest(".discovery-card");
    if (card) {
      openDiscoveryDetail(card.dataset.discoveryId);
    }
  });

  document.getElementById("discovery-detail-problems")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".discovery-problem-chip");
    if (!chip) return;
    ui.discoveryProblemFilter = chip.dataset.problem || "";
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
    renderDiscovery();
  });

  document.getElementById("discovery-backlog-list")?.addEventListener("click", async (e) => {
    const card = e.target.closest(".discovery-backlog-card");
    const id = card?.dataset.backlogId;
    if (!id) return;
    const item = (store.discoveryState?.backlog || []).find((b) => b.id === id);
    if (!item) return;

    const actionEl = e.target.closest("[data-backlog-action]");
    if (!actionEl) {
      openBacklogModal(item);
      return;
    }

    const action = actionEl.dataset.backlogAction;
    if (action === "delete") {
      const label = item.title || "this upcoming session";
      openConfirmDeleteModal({
        title: "Remove Upcoming Session",
        message: `Remove "${label}" from Upcoming? This cannot be undone.`,
        confirmLabel: "Remove",
        onConfirm: async () => {
          clearCompletedBacklogGrace(id);
          try {
            await commandClient.deleteItem("discovery.backlog", id);
            store.discoveryState.backlog = store.discoveryState.backlog.filter((b) => b.id !== id);
            renderDiscovery();
          } catch (err) {
            console.warn("Could not delete backlog item:", err);
          }
        },
      });
    } else if (action === "cycle-status") {
      const idx = BACKLOG_STATUSES.indexOf(item.status);
      const nextStatus = BACKLOG_STATUSES[(idx + 1) % BACKLOG_STATUSES.length];
      item.status = nextStatus;

      const statusBtn = actionEl;
      statusBtn.dataset.status = nextStatus;
      const labelEl = statusBtn.querySelector(".discovery-status-label");
      if (labelEl) labelEl.textContent = nextStatus;
      card.classList.toggle("is-completed", nextStatus === "Analyzed");
      card.classList.toggle("is-terminal", TERMINAL_BACKLOG_STATUSES.has(nextStatus));

      scheduleBacklogStatusCommit(item);
    } else if (action === "prep-note") {
      if (item.noteId && discoveryHooks.hasNoteById?.(item.noteId)) {
        discoveryHooks.openNoteById?.(item.noteId);
      } else if (discoveryHooks.createNoteFromDiscoveryBacklog) {
        const createdNoteId = await discoveryHooks.createNoteFromDiscoveryBacklog(item);
        if (createdNoteId) {
          await patchBacklogItem(item, { noteId: createdNoteId });
          renderDiscovery();
        }
      }
    } else if (action === "log") {
      const noteContent =
        item.noteId && discoveryHooks.getNoteContentById
          ? discoveryHooks.getNoteContentById(item.noteId)
          : { text: "", html: "" };
      openDiscoveryModal({
        title: item.topic ? `${item.title} — ${item.topic}` : item.title,
        date: getLocalDateStr(0),
        persona: item.persona,
        type: item.type,
        pm: item.pm || "",
        linkedProblems: item.linkedProblems || [],
        rawNotes: noteContent.text || stripHtml(item.notes || "").trim(),
        rawHtml: noteContent.html || plainTextToHtml(item.notes || ""),
        backlogId: item.id,
        sourceNoteId: item.noteId || "",
      });
    }
  });

  document.getElementById("discovery-backlog-status-filter")?.addEventListener("change", (e) => {
    ui.discoveryBacklogStatusFilter = e.target.value || "active";
    renderInterviewBacklog();
  });

  document.getElementById("discovery-backlog-pm-filter")?.addEventListener("change", (e) => {
    ui.discoveryBacklogPmFilter = e.target.value || "all";
    renderInterviewBacklog();
  });

  document.getElementById("discovery-backlog-list")?.addEventListener("change", async (e) => {
    const sel = e.target.closest('select[data-backlog-action="status"]');
    if (!sel) return;
    const card = e.target.closest(".discovery-backlog-card");
    const id = card?.dataset.backlogId;
    const item = (store.discoveryState?.backlog || []).find((b) => b.id === id);
    if (!item) return;
    item.status = normalizeBacklogStatus(sel.value);
    scheduleBacklogStatusCommit(item.id);
  });

  // Detail drawer buttons
  document.getElementById("btn-close-discovery-detail")?.addEventListener("click", () => {
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
  });
  document.getElementById("discovery-detail-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "discovery-detail-modal") {
      e.currentTarget.classList.add("hidden");
      return;
    }
    const probBtn = e.target.closest("[data-open-problem-id]");
    if (probBtn) {
      e.currentTarget.classList.add("hidden");
      discoveryHooks.openProblemById?.(probBtn.dataset.openProblemId);
      return;
    }
    const ideaBtn = e.target.closest("[data-open-idea-id]");
    if (ideaBtn) {
      e.currentTarget.classList.add("hidden");
      discoveryHooks.openIdeaById?.(ideaBtn.dataset.openIdeaId);
    }
  });
  document.getElementById("btn-edit-discovery-detail")?.addEventListener("click", () => {
    const entry = (store.discoveryState?.entries || []).find((x) => x.id === ui.selectedDiscoveryId);
    if (!entry) return;
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
    openDiscoveryModal(entry);
  });
  document.getElementById("btn-delete-discovery-detail")?.addEventListener("click", () => {
    const entry = (store.discoveryState?.entries || []).find((x) => x.id === ui.selectedDiscoveryId);
    if (!entry) return;
    const modal = document.getElementById("delete-discovery-modal");
    const msg = document.getElementById("delete-discovery-modal-msg");
    if (msg) {
      msg.textContent = `Delete "${entry.title || "this discovery entry"}"? This cannot be undone.`;
    }
    modal?.classList.remove("hidden");
  });

  const closeDeleteDiscoveryModal = () => {
    document.getElementById("delete-discovery-modal")?.classList.add("hidden");
  };
  document.getElementById("btn-close-delete-discovery-modal")?.addEventListener("click", closeDeleteDiscoveryModal);
  document.getElementById("btn-keep-discovery")?.addEventListener("click", closeDeleteDiscoveryModal);
  document.getElementById("delete-discovery-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "delete-discovery-modal") closeDeleteDiscoveryModal();
  });
  document.getElementById("btn-confirm-delete-discovery")?.addEventListener("click", async () => {
    const id = ui.selectedDiscoveryId;
    if (!id) return;
    try {
      await commandClient.deleteItem("discovery.entries", id);
    } catch (err) {
      console.warn("Could not delete discovery entry:", err);
      return;
    }
    store.discoveryState.entries = (store.discoveryState.entries || []).filter((x) => x.id !== id);
    ui.selectedDiscoveryId = null;
    discoveryHooks.unlinkNoteDiscovery?.(id);
    closeDeleteDiscoveryModal();
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
    renderDiscovery();
  });

  // Discovery Add/Edit modal
  document.getElementById("btn-close-discovery-edit")?.addEventListener("click", () => {
    document.getElementById("discovery-edit-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-cancel-discovery-edit")?.addEventListener("click", () => {
    document.getElementById("discovery-edit-modal")?.classList.add("hidden");
  });
  document.getElementById("discovery-edit-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "discovery-edit-modal") e.currentTarget.classList.add("hidden");
  });
  const rawFormEditor = document.getElementById("discovery-form-raw");
  if (rawFormEditor) {
    attachRichTextBehaviors(rawFormEditor, () => {}, { allowImages: true });
  }
  const backlogNotesEditor = document.getElementById("backlog-form-notes");
  if (backlogNotesEditor) {
    attachRichTextBehaviors(backlogNotesEditor);
  }

  document.getElementById("discovery-form-backlog-select")?.addEventListener("change", (e) => {
    const selectedId = e.target?.value || "";
    const backlogIdInput = document.getElementById("discovery-form-backlog-id");
    if (backlogIdInput) backlogIdInput.value = selectedId;
    if (!selectedId) return;
    const item = (store.discoveryState?.backlog || []).find((b) => b.id === selectedId);
    if (!item) return;
    const personaInput = document.getElementById("discovery-form-persona");
    const typeInput = document.getElementById("discovery-form-type");
    const problemsInput = document.getElementById("discovery-form-problems");
    if (personaInput && DISCOVERY_PERSONAS.includes(item.persona)) personaInput.value = item.persona;
    if (typeInput && DISCOVERY_TYPES.includes(item.type)) typeInput.value = item.type;
    syncPersonaFieldVisibility(typeInput?.value || "Interview", personaInput);
    if (problemsInput && !problemsInput.value.trim() && Array.isArray(item.linkedProblems) && item.linkedProblems.length) {
      problemsInput.value = item.linkedProblems.join(", ");
    }
  });

  document.getElementById("discovery-form-type")?.addEventListener("change", (e) => {
    syncPersonaFieldVisibility(e.target.value, document.getElementById("discovery-form-persona"));
  });

  document.getElementById("backlog-form-type")?.addEventListener("change", (e) => {
    syncPersonaFieldVisibility(e.target.value, document.getElementById("backlog-form-persona"));
  });

  document.getElementById("discovery-edit-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("discovery-form-id")?.value.trim();
    const backlogId = document.getElementById("discovery-form-backlog-id")?.value.trim();
    const sourceNoteId = document.getElementById("discovery-form-source-note-id")?.value.trim();
    const title = document.getElementById("discovery-form-title")?.value.trim();
    const date = document.getElementById("discovery-form-date")?.value.trim() || getLocalDateStr(0);
    const type = document.getElementById("discovery-form-type")?.value || "Interview";
    const persona = PERSONA_RELEVANT_TYPES.has(type)
      ? document.getElementById("discovery-form-persona")?.value || "PM"
      : "";
    const summary = document.getElementById("discovery-form-summary")?.value.trim() || "";
    const linkedProblems = parseCsvTags(document.getElementById("discovery-form-problems")?.value);
    const pm = document.getElementById("discovery-form-pm")?.value.trim() || "";
    const tags = parseCsvTags(document.getElementById("discovery-form-tags")?.value);
    const rawEl = document.getElementById("discovery-form-raw");
    const sanitizedHtml = sanitizeTodoHtml(rawEl?.innerHTML || "");
    const rawNotes = htmlToMarkdown(sanitizedHtml);
    const rawHtml = sanitizedHtml.includes("<img") ? sanitizedHtml : "";
    const errEl = document.getElementById("discovery-form-error");

    if (!title) {
      if (errEl) errEl.textContent = "Title is required.";
      return;
    }

    const entries = store.discoveryState.entries || [];
    let savedId = id;

    if (id) {
      const idx = entries.findIndex((x) => x.id === id);
      if (idx >= 0) {
        const ok = await patchDiscoveryEntry(entries[idx], {
          title,
          date,
          persona,
          type,
          pm,
          summary,
          linkedProblems,
          tags,
          rawNotes,
          rawHtml,
          sourceNoteId: sourceNoteId || entries[idx].sourceNoteId || "",
        });
        if (!ok) {
          if (errEl) errEl.textContent = "Could not save discovery entry.";
          return;
        }
      }
    } else {
      const payload = {
        id: `disc-${Date.now()}`,
        title,
        date,
        persona,
        type,
        pm,
        summary,
        linkedProblems,
        tags,
        rawNotes,
        rawHtml,
        backlogId,
        sourceNoteId,
      };
      try {
        const created = normalizeEntry(await commandClient.createItem("discovery.entries", payload));
        savedId = created.id;
        entries.unshift(created);
      } catch (err) {
        if (errEl) errEl.textContent = err?.message || "Could not create discovery entry.";
        return;
      }
    }

    if (sourceNoteId) {
      discoveryHooks.linkNoteToDiscovery?.(sourceNoteId, savedId);
    }

    if (backlogId) {
      const bk = (store.discoveryState.backlog || []).find((b) => b.id === backlogId);
      if (bk && bk.discoveryId !== savedId) {
        await patchBacklogItem(bk, { discoveryId: savedId });
      }
    }

    store.discoveryState.entries = entries;
    document.getElementById("discovery-edit-modal")?.classList.add("hidden");
    renderDiscovery();
  });

  // Backlog Add/Edit modal
  document.getElementById("btn-close-discovery-backlog")?.addEventListener("click", () => {
    document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-cancel-discovery-backlog")?.addEventListener("click", () => {
    document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
  });
  document.getElementById("discovery-backlog-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "discovery-backlog-modal") e.currentTarget.classList.add("hidden");
  });
  const backlogSearchEl = document.getElementById("backlog-form-problem-search");
  const backlogSuggestionsEl = document.getElementById("backlog-problem-suggestions");
  const backlogChipsEl = document.getElementById("backlog-form-problems-chips");

  if (backlogSearchEl && backlogSuggestionsEl) {
    backlogSearchEl.addEventListener("focus", () => {
      renderBacklogProblemSuggestions(backlogSearchEl.value);
      backlogSuggestionsEl.classList.remove("hidden");
    });
    backlogSearchEl.addEventListener("input", () => {
      renderBacklogProblemSuggestions(backlogSearchEl.value);
      backlogSuggestionsEl.classList.remove("hidden");
    });
    backlogSearchEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        backlogSuggestionsEl.classList.add("hidden");
      } else if (e.key === "Enter" && !backlogSuggestionsEl.classList.contains("hidden")) {
        const firstBtn = backlogSuggestionsEl.querySelector("[data-link-backlog-problem]");
        if (firstBtn) {
          e.preventDefault();
          const pid = firstBtn.getAttribute("data-link-backlog-problem");
          if (pid && !backlogModalLinkedProblems.includes(pid)) {
            backlogModalLinkedProblems.push(pid);
            backlogSearchEl.value = "";
            backlogSuggestionsEl.classList.add("hidden");
            renderBacklogProblemChips();
          }
        }
      }
    });
  }

  backlogSuggestionsEl?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-link-backlog-problem]");
    if (!btn) return;
    const pid = btn.getAttribute("data-link-backlog-problem");
    if (pid && !backlogModalLinkedProblems.includes(pid)) {
      backlogModalLinkedProblems.push(pid);
    }
    if (backlogSearchEl) backlogSearchEl.value = "";
    backlogSuggestionsEl.classList.add("hidden");
    renderBacklogProblemChips();
  });

  backlogChipsEl?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-backlog-problem]");
    if (!btn) return;
    const pid = btn.getAttribute("data-remove-backlog-problem");
    backlogModalLinkedProblems = backlogModalLinkedProblems.filter((id) => id !== pid);
    renderBacklogProblemChips();
  });

  document.addEventListener("click", (e) => {
    if (!backlogSuggestionsEl || backlogSuggestionsEl.classList.contains("hidden")) return;
    const picker = backlogSearchEl?.closest(".idea-problem-picker");
    if (picker && !picker.contains(e.target)) {
      backlogSuggestionsEl.classList.add("hidden");
    }
  });

  document.getElementById("discovery-backlog-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("backlog-form-id")?.value.trim();
    const title = document.getElementById("backlog-form-title")?.value.trim();
    if (!title) return;
    const topic = document.getElementById("backlog-form-topic")?.value.trim() || "";
    const type = document.getElementById("backlog-form-type")?.value || "Interview";
    const persona = PERSONA_RELEVANT_TYPES.has(type)
      ? document.getElementById("backlog-form-persona")?.value || "PM"
      : "";
    const status = document.getElementById("backlog-form-status")?.value || "New";
    const statusNotes = document.getElementById("backlog-form-status-notes")?.value.trim() || "";
    const scheduledDate = document.getElementById("backlog-form-date")?.value.trim() || "";
    const pm = document.getElementById("backlog-form-pm")?.value.trim() || "";
    const linkedProblems = [...backlogModalLinkedProblems];
    const notesEl = document.getElementById("backlog-form-notes");
    const cleanNotes = notesEl ? sanitizeTodoHtml(notesEl.innerHTML) : "";
    const notes = stripHtml(cleanNotes).trim() || cleanNotes.includes("<img") ? cleanNotes : "";

    const backlog = store.discoveryState.backlog || [];
    if (id) {
      const idx = backlog.findIndex((b) => b.id === id);
      if (idx >= 0) {
        const ok = await patchBacklogItem(backlog[idx], {
          title,
          topic,
          persona,
          type,
          pm,
          status,
          statusNotes,
          scheduledDate,
          linkedProblems,
          notes,
        });
        if (!ok) return;
        if (status === "Analyzed") {
          scheduleCompletedBacklogHide(id);
        } else {
          clearCompletedBacklogGrace(id);
        }
      }
      store.discoveryState.backlog = backlog;
    } else {
      const payload = {
        id: `bk-${Date.now()}`,
        title,
        topic,
        persona,
        type,
        pm,
        status,
        statusNotes,
        scheduledDate,
        linkedProblems,
        notes,
      };
      try {
        const item = normalizeBacklogItem(await commandClient.createItem("discovery.backlog", payload));
        store.discoveryState.backlog = [item, ...backlog];
      } catch (err) {
        console.warn("Could not create backlog item:", err);
        return;
      }
    }
    document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
    renderDiscovery();
  });
}
