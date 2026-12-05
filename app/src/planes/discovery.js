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

import { readDomainStorage, writeDomainStorage } from "../core/env.js";
import { store, ui, DISCOVERY_STORAGE_KEY, writeFolderJson } from "../core/state.js";
import { escapeHtml, getLocalDateStr } from "../core/utils.js";

export const DISCOVERY_PERSONAS = ["PM", "Engineer", "Business Analyst", "Leader"];
export const DISCOVERY_TYPES = ["Interview", "Viability/Test", "Telemetry", "Support", "Competitive"];
export const BACKLOG_STATUSES = ["Needs Scheduling", "Scheduled", "Completed"];
const DEFAULT_WEEKLY_TARGET = 2;

function parseCsvTags(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeEntry(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    id: String(safe.id || `disc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim(),
    date: String(safe.date || getLocalDateStr(0)).slice(0, 10),
    persona: DISCOVERY_PERSONAS.includes(safe.persona) ? safe.persona : "PM",
    type: DISCOVERY_TYPES.includes(safe.type) ? safe.type : "Interview",
    summary: String(safe.summary || ""),
    rawNotes: String(safe.rawNotes || ""),
    linkedProblems: Array.isArray(safe.linkedProblems)
      ? safe.linkedProblems.map((p) => String(p || "").trim()).filter(Boolean)
      : parseCsvTags(safe.linkedProblems),
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : parseCsvTags(safe.tags),
    backlogId: safe.backlogId ? String(safe.backlogId) : "",
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: safe.updatedAt || new Date().toISOString(),
  };
}

function normalizeBacklogItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    id: String(safe.id || `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim(),
    persona: DISCOVERY_PERSONAS.includes(safe.persona) ? safe.persona : "PM",
    type: DISCOVERY_TYPES.includes(safe.type) ? safe.type : "Interview",
    status: BACKLOG_STATUSES.includes(safe.status) ? safe.status : "Needs Scheduling",
    scheduledDate: String(safe.scheduledDate || "").slice(0, 10),
    notes: String(safe.notes || ""),
    linkedProblems: Array.isArray(safe.linkedProblems)
      ? safe.linkedProblems.map((p) => String(p || "").trim()).filter(Boolean)
      : parseCsvTags(safe.linkedProblems),
    discoveryId: safe.discoveryId ? String(safe.discoveryId) : "",
  };
}

export function normalizeDiscoveryState(raw) {
  const safe = raw && typeof raw === "object" ? raw : {};
  const target = Number(safe.weeklyTarget);
  return {
    weeklyTarget: Number.isFinite(target) && target > 0 ? target : DEFAULT_WEEKLY_TARGET,
    entries: Array.isArray(safe.entries) ? safe.entries.map(normalizeEntry) : [],
    backlog: Array.isArray(safe.backlog) ? safe.backlog.map(normalizeBacklogItem) : [],
  };
}

export function loadDiscovery() {
  try {
    const parsed = readDomainStorage("discovery", DISCOVERY_STORAGE_KEY);
    if (parsed && typeof parsed === "object") {
      return normalizeDiscoveryState(parsed);
    }
  } catch (err) {
    console.warn("Could not parse discovery storage, starting empty.", err);
  }
  return { weeklyTarget: DEFAULT_WEEKLY_TARGET, entries: [], backlog: [] };
}

export async function hydrateDiscoveryFromServer() {
  try {
    const resp = await fetch("/data/discovery.json", { cache: "no-store" });
    if (!resp.ok) return false;
    const parsed = await resp.json();
    if (!parsed || typeof parsed !== "object") return false;
    const normalized = normalizeDiscoveryState(parsed);
    const hasServerItems = normalized.entries.length > 0 || normalized.backlog.length > 0;
    const hasLocalItems =
      (store.discoveryState?.entries?.length || 0) > 0 ||
      (store.discoveryState?.backlog?.length || 0) > 0;
    if (hasServerItems || !hasLocalItems) {
      store.discoveryState = normalized;
      await writeDomainStorage("discovery", store.discoveryState, DISCOVERY_STORAGE_KEY);
      renderDiscovery();
    }
    return true;
  } catch {
    // Server /data endpoint is optional (e.g. static server or file://)
    return false;
  }
}

export async function persistDiscovery() {
  await writeDomainStorage("discovery", store.discoveryState, DISCOVERY_STORAGE_KEY);
  await writeFolderJson("discovery.json", store.discoveryState);
  if (!ui.hasDataServer) return;
  try {
    await fetch("/data/discovery.json", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(store.discoveryState, null, 2),
    });
  } catch {
    // Ignore when Python helper /data endpoint is unavailable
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

export function computeDiscoveryMetrics(entries, weeklyTarget = DEFAULT_WEEKLY_TARGET, refDate = new Date()) {
  const list = Array.isArray(entries) ? entries : [];
  const target = Number(weeklyTarget) > 0 ? Number(weeklyTarget) : DEFAULT_WEEKLY_TARGET;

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
          return [
            `${idx + 1}. **${e.title}** (${e.date} · ${e.persona} · ${e.type})`,
            `   - Linked Problems: ${problems}`,
            `   - Key Takeaways: ${e.summary || "(none)"}`,
          ].join("\n");
        })
        .join("\n\n")
    : "(No matching discovery entries currently visible.)";

  return [
    "You are my Product Discovery synthesis partner.",
    `Active View Filters: ${filterLine}`,
    `Visible Insights (${entries.length}):`,
    "",
    itemsBlock,
    "",
    "Please synthesize these findings into:",
    "1. Top recurring customer pain points & patterns",
    "2. Evidence strength & notable contradictions",
    "3. Recommended next discovery questions or experiments",
  ].join("\n");
}

export function buildGeminiEntryPrompt(entry) {
  const problems = (entry.linkedProblems || []).length ? entry.linkedProblems.join(", ") : "None";
  const tags = (entry.tags || []).length ? entry.tags.join(", ") : "None";
  return [
    "You are my Product Discovery synthesis partner. Analyze this discovery record:",
    "",
    `Title: ${entry.title}`,
    `Date: ${entry.date} | Persona: ${entry.persona} | Type: ${entry.type}`,
    `Linked Problems/Opportunities: ${problems}`,
    `Tags: ${tags}`,
    "",
    "Key Takeaways:",
    entry.summary || "(none)",
    "",
    "Raw Notes:",
    entry.rawNotes || "(none)",
    "",
    "Please extract:",
    "1. Core underlying customer problem(s) and jobs-to-be-done",
    "2. Key quotes or evidence to highlight for stakeholders",
    "3. Suggested follow-up questions or opportunity hypotheses",
  ].join("\n");
}

async function copyTextWithFeedback(text, btnEl) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (btnEl) {
      const original = btnEl.textContent;
      btnEl.textContent = "Copied ✓";
      setTimeout(() => {
        btnEl.textContent = original;
      }, 1800);
    }
  } catch (err) {
    console.warn("Clipboard copy failed:", err);
  }
}

function renderPulseAndFilters(metrics) {
  const weeklyCountEl = document.getElementById("discovery-weekly-count");
  const weeklyTargetEl = document.getElementById("discovery-weekly-target");
  const weeklyStatusEl = document.getElementById("discovery-weekly-status");
  const weeklyProgressEl = document.getElementById("discovery-weekly-progress");
  const quarterLabelEl = document.getElementById("discovery-quarter-label");
  const quarterCountEl = document.getElementById("discovery-quarter-count");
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
  if (totalCountEl) totalCountEl.textContent = String(metrics.totalCount);

  const backlog = store.discoveryState?.backlog || [];
  const openBacklog = backlog.filter((b) => b.status !== "Completed").length;
  if (backlogSummaryEl) backlogSummaryEl.textContent = `${openBacklog} queued`;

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
            <span class="discovery-badge discovery-badge-persona">${escapeHtml(entry.persona)}</span>
            <span class="discovery-badge discovery-badge-type">${escapeHtml(entry.type)}</span>
            ${tagsHtml}
          </div>
          ${entry.summary ? `<p class="discovery-card-summary">${escapeHtml(entry.summary)}</p>` : ""}
          ${problemsHtml ? `<div class="discovery-chips-row">${problemsHtml}</div>` : ""}
        </article>
      `;
    })
    .join("");
}

function renderInterviewBacklog() {
  const listEl = document.getElementById("discovery-backlog-list");
  const countEl = document.getElementById("discovery-backlog-count");
  const backlog = [...(store.discoveryState?.backlog || [])];
  if (countEl) countEl.textContent = String(backlog.length);
  if (!listEl) return;

  if (backlog.length === 0) {
    listEl.innerHTML = `
      <div class="discovery-empty-state">
        <p>No planned sessions yet.</p>
        <p class="muted">Add upcoming customer interviews with <strong>+ Session</strong>.</p>
      </div>
    `;
    return;
  }

  const rank = { "Needs Scheduling": 0, Scheduled: 1, Completed: 2 };
  backlog.sort((a, b) => {
    const r = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
    if (r !== 0) return r;
    const da = a.scheduledDate || "9999-99-99";
    const db = b.scheduledDate || "9999-99-99";
    return da.localeCompare(db);
  });

  listEl.innerHTML = backlog
    .map((item) => {
      const statusOptions = BACKLOG_STATUSES.map(
        (s) => `<option value="${escapeHtml(s)}"${item.status === s ? " selected" : ""}>${escapeHtml(s)}</option>`
      ).join("");
      const isDone = item.status === "Completed";
      return `
        <div class="discovery-backlog-card${isDone ? " is-completed" : ""}" data-backlog-id="${escapeHtml(item.id)}">
          <div class="discovery-backlog-top">
            <span class="discovery-backlog-title">${escapeHtml(item.title)}</span>
            <button type="button" class="btn btn-xs btn-ghost" data-backlog-action="delete" title="Remove session">✕</button>
          </div>
          <div class="discovery-backlog-meta">
            <span class="discovery-badge discovery-badge-persona">${escapeHtml(item.persona)}</span>
            <span class="discovery-badge discovery-badge-type">${escapeHtml(item.type)}</span>
            ${item.scheduledDate ? `<span>${escapeHtml(formatDisplayDate(item.scheduledDate))}</span>` : ""}
          </div>
          ${item.notes ? `<div class="discovery-backlog-notes">${escapeHtml(item.notes)}</div>` : ""}
          <div class="discovery-backlog-actions">
            <select class="discovery-status-select" data-backlog-action="status" data-status="${escapeHtml(item.status)}" aria-label="Session status">
              ${statusOptions}
            </select>
            <button type="button" class="btn btn-xs btn-secondary" data-backlog-action="log">
              ${isDone ? "Log Again" : "Log Discovery"}
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

export function renderDiscovery() {
  const entries = store.discoveryState?.entries || [];
  const metrics = computeDiscoveryMetrics(entries, store.discoveryState?.weeklyTarget);
  renderPulseAndFilters(metrics);
  const filtered = getFilteredDiscoveryEntries();
  renderDiscoveryStream(filtered);
  renderInterviewBacklog();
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
  const problemsWrap = document.getElementById("discovery-detail-problems-wrap");
  const problemsEl = document.getElementById("discovery-detail-problems");
  const tagsWrap = document.getElementById("discovery-detail-tags-wrap");
  const tagsEl = document.getElementById("discovery-detail-tags");
  const rawEl = document.getElementById("discovery-detail-raw");

  if (titleEl) titleEl.textContent = entry.title;
  if (badgesEl) {
    badgesEl.innerHTML = `
      <span class="discovery-badge discovery-badge-persona">${escapeHtml(entry.persona)}</span>
      <span class="discovery-badge discovery-badge-type">${escapeHtml(entry.type)}</span>
    `;
  }
  if (metaEl) metaEl.textContent = `Logged ${formatDisplayDate(entry.date)}`;
  if (summaryEl) summaryEl.textContent = entry.summary || "No summary provided.";

  const probs = entry.linkedProblems || [];
  if (problemsWrap && problemsEl) {
    problemsWrap.classList.toggle("hidden", probs.length === 0);
    problemsEl.innerHTML = probs
      .map((p) => `<button type="button" class="discovery-problem-chip" data-problem="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
      .join("");
  }

  const tags = entry.tags || [];
  if (tagsWrap && tagsEl) {
    tagsWrap.classList.toggle("hidden", tags.length === 0);
    tagsEl.innerHTML = tags.map((t) => `<span class="discovery-tag-chip">#${escapeHtml(t)}</span>`).join("");
  }

  if (rawEl) rawEl.textContent = entry.rawNotes || "No raw notes recorded.";
  modal?.classList.remove("hidden");
}

export function openDiscoveryModal(prefill = null) {
  const modal = document.getElementById("discovery-edit-modal");
  const heading = document.getElementById("discovery-edit-modal-title");
  const idInput = document.getElementById("discovery-form-id");
  const backlogIdInput = document.getElementById("discovery-form-backlog-id");
  const titleInput = document.getElementById("discovery-form-title");
  const dateInput = document.getElementById("discovery-form-date");
  const personaInput = document.getElementById("discovery-form-persona");
  const typeInput = document.getElementById("discovery-form-type");
  const summaryInput = document.getElementById("discovery-form-summary");
  const problemsInput = document.getElementById("discovery-form-problems");
  const tagsInput = document.getElementById("discovery-form-tags");
  const rawInput = document.getElementById("discovery-form-raw");
  const errEl = document.getElementById("discovery-form-error");

  const isEdit = Boolean(prefill && prefill.id);
  if (heading) heading.textContent = isEdit ? "Edit Discovery" : "Log Discovery";
  if (idInput) idInput.value = isEdit ? prefill.id : "";
  if (backlogIdInput) backlogIdInput.value = prefill?.backlogId || "";
  if (titleInput) titleInput.value = prefill?.title || "";
  if (dateInput) dateInput.value = prefill?.date || getLocalDateStr(0);
  if (personaInput) personaInput.value = DISCOVERY_PERSONAS.includes(prefill?.persona) ? prefill.persona : "PM";
  if (typeInput) typeInput.value = DISCOVERY_TYPES.includes(prefill?.type) ? prefill.type : "Interview";
  if (summaryInput) summaryInput.value = prefill?.summary || "";
  if (problemsInput) {
    problemsInput.value = Array.isArray(prefill?.linkedProblems)
      ? prefill.linkedProblems.join(", ")
      : prefill?.linkedProblems || "";
  }
  if (tagsInput) {
    tagsInput.value = Array.isArray(prefill?.tags) ? prefill.tags.join(", ") : prefill?.tags || "";
  }
  if (rawInput) rawInput.value = prefill?.rawNotes || "";
  if (errEl) errEl.textContent = "";

  modal?.classList.remove("hidden");
  titleInput?.focus();
}

export function openBacklogModal(item = null) {
  const modal = document.getElementById("discovery-backlog-modal");
  const heading = document.getElementById("discovery-backlog-modal-title");
  const idInput = document.getElementById("backlog-form-id");
  const titleInput = document.getElementById("backlog-form-title");
  const personaInput = document.getElementById("backlog-form-persona");
  const typeInput = document.getElementById("backlog-form-type");
  const statusInput = document.getElementById("backlog-form-status");
  const dateInput = document.getElementById("backlog-form-date");
  const problemsInput = document.getElementById("backlog-form-problems");
  const notesInput = document.getElementById("backlog-form-notes");

  const isEdit = Boolean(item && item.id);
  if (heading) heading.textContent = isEdit ? "Edit Interview Session" : "Add Interview Session";
  if (idInput) idInput.value = isEdit ? item.id : "";
  if (titleInput) titleInput.value = item?.title || "";
  if (personaInput) personaInput.value = DISCOVERY_PERSONAS.includes(item?.persona) ? item.persona : "PM";
  if (typeInput) typeInput.value = DISCOVERY_TYPES.includes(item?.type) ? item.type : "Interview";
  if (statusInput) statusInput.value = BACKLOG_STATUSES.includes(item?.status) ? item.status : "Needs Scheduling";
  if (dateInput) dateInput.value = item?.scheduledDate || "";
  if (problemsInput) {
    problemsInput.value = Array.isArray(item?.linkedProblems) ? item.linkedProblems.join(", ") : "";
  }
  if (notesInput) notesInput.value = item?.notes || "";

  modal?.classList.remove("hidden");
  titleInput?.focus();
}

export function closeDiscoveryModals() {
  document.getElementById("discovery-detail-modal")?.classList.add("hidden");
  document.getElementById("discovery-edit-modal")?.classList.add("hidden");
  document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
}

export function bindDiscoveryEvents() {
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
    const actionEl = e.target.closest("[data-backlog-action]");
    if (!actionEl) return;
    const card = e.target.closest(".discovery-backlog-card");
    const id = card?.dataset.backlogId;
    if (!id) return;
    const action = actionEl.dataset.backlogAction;
    const item = (store.discoveryState?.backlog || []).find((b) => b.id === id);
    if (!item) return;

    if (action === "delete") {
      store.discoveryState.backlog = store.discoveryState.backlog.filter((b) => b.id !== id);
      await persistDiscovery();
      renderDiscovery();
    } else if (action === "log") {
      openDiscoveryModal({
        title: item.title,
        date: getLocalDateStr(0),
        persona: item.persona,
        type: item.type,
        linkedProblems: item.linkedProblems || [],
        rawNotes: item.notes || "",
        backlogId: item.id,
      });
    }
  });

  document.getElementById("discovery-backlog-list")?.addEventListener("change", async (e) => {
    const sel = e.target.closest('select[data-backlog-action="status"]');
    if (!sel) return;
    const card = e.target.closest(".discovery-backlog-card");
    const id = card?.dataset.backlogId;
    const item = (store.discoveryState?.backlog || []).find((b) => b.id === id);
    if (!item) return;
    item.status = BACKLOG_STATUSES.includes(sel.value) ? sel.value : "Needs Scheduling";
    await persistDiscovery();
    renderDiscovery();
  });

  // Detail drawer buttons
  document.getElementById("btn-close-discovery-detail")?.addEventListener("click", () => {
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
  });
  document.getElementById("discovery-detail-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "discovery-detail-modal") {
      e.currentTarget.classList.add("hidden");
    }
  });
  document.getElementById("btn-edit-discovery-detail")?.addEventListener("click", () => {
    const entry = (store.discoveryState?.entries || []).find((x) => x.id === ui.selectedDiscoveryId);
    if (!entry) return;
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
    openDiscoveryModal(entry);
  });
  document.getElementById("btn-delete-discovery-detail")?.addEventListener("click", async () => {
    const id = ui.selectedDiscoveryId;
    if (!id) return;
    store.discoveryState.entries = (store.discoveryState.entries || []).filter((x) => x.id !== id);
    ui.selectedDiscoveryId = null;
    document.getElementById("discovery-detail-modal")?.classList.add("hidden");
    await persistDiscovery();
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
  document.getElementById("discovery-edit-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("discovery-form-id")?.value.trim();
    const backlogId = document.getElementById("discovery-form-backlog-id")?.value.trim();
    const title = document.getElementById("discovery-form-title")?.value.trim();
    const date = document.getElementById("discovery-form-date")?.value.trim() || getLocalDateStr(0);
    const persona = document.getElementById("discovery-form-persona")?.value || "PM";
    const type = document.getElementById("discovery-form-type")?.value || "Interview";
    const summary = document.getElementById("discovery-form-summary")?.value.trim() || "";
    const linkedProblems = parseCsvTags(document.getElementById("discovery-form-problems")?.value);
    const tags = parseCsvTags(document.getElementById("discovery-form-tags")?.value);
    const rawNotes = document.getElementById("discovery-form-raw")?.value || "";
    const errEl = document.getElementById("discovery-form-error");

    if (!title) {
      if (errEl) errEl.textContent = "Title is required.";
      return;
    }

    const nowIso = new Date().toISOString();
    const entries = store.discoveryState.entries || [];
    let savedId = id;

    if (id) {
      const idx = entries.findIndex((x) => x.id === id);
      if (idx >= 0) {
        entries[idx] = normalizeEntry({
          ...entries[idx],
          title,
          date,
          persona,
          type,
          summary,
          linkedProblems,
          tags,
          rawNotes,
          updatedAt: nowIso,
        });
      }
    } else {
      const created = normalizeEntry({
        id: `disc-${Date.now()}`,
        title,
        date,
        persona,
        type,
        summary,
        linkedProblems,
        tags,
        rawNotes,
        backlogId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      savedId = created.id;
      entries.unshift(created);
    }

    if (backlogId) {
      const bk = (store.discoveryState.backlog || []).find((b) => b.id === backlogId);
      if (bk) {
        bk.status = "Completed";
        bk.discoveryId = savedId;
      }
    }

    store.discoveryState.entries = entries;
    document.getElementById("discovery-edit-modal")?.classList.add("hidden");
    await persistDiscovery();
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
  document.getElementById("discovery-backlog-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = document.getElementById("backlog-form-title")?.value.trim();
    if (!title) return;
    const persona = document.getElementById("backlog-form-persona")?.value || "PM";
    const type = document.getElementById("backlog-form-type")?.value || "Interview";
    const status = document.getElementById("backlog-form-status")?.value || "Needs Scheduling";
    const scheduledDate = document.getElementById("backlog-form-date")?.value.trim() || "";
    const linkedProblems = parseCsvTags(document.getElementById("backlog-form-problems")?.value);
    const notes = document.getElementById("backlog-form-notes")?.value.trim() || "";

    const item = normalizeBacklogItem({
      id: `bk-${Date.now()}`,
      title,
      persona,
      type,
      status,
      scheduledDate,
      linkedProblems,
      notes,
    });
    store.discoveryState.backlog = [item, ...(store.discoveryState.backlog || [])];
    document.getElementById("discovery-backlog-modal")?.classList.add("hidden");
    await persistDiscovery();
    renderDiscovery();
  });
}
