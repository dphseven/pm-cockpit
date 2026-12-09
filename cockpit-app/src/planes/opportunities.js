/**
 * @fileoverview Problems & Opportunities Viewer (`problems-opportunities.json`):
 * read-only viewer for customer frictions and unmet needs with Type/Status/Origin
 * filtering, global search, and linked Discovery evidence inspection.
 *
 * Guidelines & Agent Considerations:
 * - Keep imports restricted to `../core/*` (never import from `ui/`, `integrations/`, or other `planes/`).
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 * - Hydrates from `GET /data/problems-opportunities.json` when the local data server is active.
 */

import { fetchCollection, saveCollection } from "../core/env.js";
import { store, ui, PROBLEMS_STORAGE_KEY } from "../core/state.js";
import { escapeHtml } from "../core/utils.js";

export const PROBLEM_TYPES = ["Problem", "Opportunity"];
export const PROBLEM_ORIGINS = ["Customer Discovery", "Internal Stakeholder"];
export const PROBLEM_STATUSES = ["New", "Validated", "Addressed", "Parked"];

let opportunitiesHooks = {};

export function registerOpportunitiesHooks(hooks) {
  opportunitiesHooks = hooks || {};
}

function normalizeLinkedDiscovery(link) {
  const safe = link && typeof link === "object" ? link : {};
  const rel = String(safe.relation || "supports").toLowerCase();
  return {
    discoveryId: String(safe.discoveryId || "").trim(),
    relation: rel === "contradicts" ? "contradicts" : "supports",
    note: String(safe.note || "").trim(),
  };
}

function normalizeProblemItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    id: String(safe.id || `prob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim(),
    summary: String(safe.summary || "").trim(),
    type: PROBLEM_TYPES.includes(safe.type) ? safe.type : "Problem",
    origin: PROBLEM_ORIGINS.includes(safe.origin) ? safe.origin : "Customer Discovery",
    source: String(safe.source || "").trim(),
    status: PROBLEM_STATUSES.includes(safe.status) ? safe.status : "New",
    linkedDiscovery: Array.isArray(safe.linkedDiscovery)
      ? safe.linkedDiscovery.map(normalizeLinkedDiscovery).filter((l) => l.discoveryId)
      : [],
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [],
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: safe.updatedAt || new Date().toISOString(),
  };
}

export function normalizeProblemsState(raw) {
  if (Array.isArray(raw)) {
    return { problems: raw.map(normalizeProblemItem) };
  }
  const safe = raw && typeof raw === "object" ? raw : {};
  return {
    problems: Array.isArray(safe.problems) ? safe.problems.map(normalizeProblemItem) : [],
  };
}

export async function loadProblems() {
  try {
    const parsed = await fetchCollection("problems", PROBLEMS_STORAGE_KEY);
    if (parsed && (Array.isArray(parsed) || typeof parsed === "object")) {
      return normalizeProblemsState(parsed);
    }
  } catch (err) {
    console.warn("Could not load problems collection, starting empty.", err);
  }
  return { problems: [] };
}

export async function persistProblems() {
  await saveCollection("problems", store.problemsState.problems, PROBLEMS_STORAGE_KEY);
}

export async function hydrateProblemsFromServer() {
  try {
    const parsed = await fetchCollection("problems", PROBLEMS_STORAGE_KEY);
    if (!parsed || (!Array.isArray(parsed) && typeof parsed !== "object")) return false;
    store.problemsState = normalizeProblemsState(parsed);
    renderOpportunities();
    return true;
  } catch {
    return false;
  }
}

const STATUS_SORT_ORDER = {
  Validated: 0,
  New: 1,
  Addressed: 2,
  Parked: 3,
};

function countSupports(item) {
  return item.linkedDiscovery.filter((l) => l.relation === "supports").length;
}

function netEvidenceScore(item) {
  let score = 0;
  for (const l of item.linkedDiscovery) {
    score += l.relation === "contradicts" ? -1 : 1;
  }
  return score;
}

function getFilteredProblems(allProblems) {
  const query = (ui.searchQuery || "").trim().toLowerCase();
  return allProblems
    .filter((item) => {
      if (ui.problemsTypeFilter !== "all" && item.type !== ui.problemsTypeFilter) return false;
      if (ui.problemsStatusFilter !== "all") {
        if (item.status !== ui.problemsStatusFilter) return false;
      } else if (!query && (item.status === "Addressed" || item.status === "Parked")) {
        return false;
      }
      if (ui.problemsOriginFilter !== "all" && item.origin !== ui.problemsOriginFilter) return false;
      if (query) {
        const haystack = [
          item.id,
          item.title,
          item.summary,
          item.type,
          item.origin,
          item.source,
          item.status,
          ...item.tags,
          ...item.linkedDiscovery.map((l) => `${l.discoveryId} ${l.note}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const rankA = STATUS_SORT_ORDER[a.status] ?? 99;
      const rankB = STATUS_SORT_ORDER[b.status] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      const netDiff = netEvidenceScore(b) - netEvidenceScore(a);
      if (netDiff !== 0) return netDiff;
      const supDiff = countSupports(b) - countSupports(a);
      if (supDiff !== 0) return supDiff;
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
}

function statusClass(status) {
  switch (status) {
    case "Validated":
      return "status-validated";
    case "New":
      return "status-new";
    case "Addressed":
      return "status-addressed";
    case "Parked":
      return "status-parked";
    default:
      return "status-new";
  }
}

function formatShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function syncFilterControls() {
  const typeEl = document.getElementById("opp-type-filter");
  if (typeEl) {
    typeEl.value = ui.problemsTypeFilter;
    typeEl.classList.toggle("is-active", ui.problemsTypeFilter !== "all");
  }
  const statusEl = document.getElementById("opp-status-filter");
  if (statusEl) {
    statusEl.value = ui.problemsStatusFilter;
    statusEl.classList.toggle("is-active", ui.problemsStatusFilter !== "all");
  }
  const originEl = document.getElementById("opp-origin-filter");
  if (originEl) {
    originEl.value = ui.problemsOriginFilter;
    originEl.classList.toggle("is-active", ui.problemsOriginFilter !== "all");
  }
  const hasFilters =
    ui.problemsTypeFilter !== "all" ||
    ui.problemsStatusFilter !== "all" ||
    ui.problemsOriginFilter !== "all" ||
    Boolean((ui.searchQuery || "").trim());
  document.getElementById("btn-clear-opp-filters")?.classList.toggle("hidden", !hasFilters);
}

function renderMetrics(allProblems) {
  const openCount = allProblems.filter(
    (p) => p.status !== "Addressed" && p.status !== "Parked"
  ).length;
  const validated = allProblems.filter((p) => p.status === "Validated").length;
  const newCount = allProblems.filter((p) => p.status === "New").length;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setText("opp-open-count", openCount);
  setText("opp-validated-count", validated);
  setText("opp-new-count", newCount);
}

function renderProblemCard(item) {
  const isSelected = item.id === ui.selectedProblemId;
  const supportsCount = item.linkedDiscovery.filter((l) => l.relation === "supports").length;
  const contradictsCount = item.linkedDiscovery.filter((l) => l.relation === "contradicts").length;
  const originClass =
    item.origin === "Internal Stakeholder" ? "origin-internal" : "origin-customer";
  const originTextClass =
    item.origin === "Internal Stakeholder" ? "is-internal" : "is-customer";

  return `
    <article class="opp-card ${originClass} ${isSelected ? "is-selected" : ""}" data-opp-id="${escapeHtml(item.id)}" tabindex="0" role="button">
      <div class="opp-card-top">
        <div class="opp-card-title-wrap">
          <span class="opp-origin-text ${originTextClass}">${escapeHtml(item.origin)}</span>
          <h4 class="opp-card-title">${escapeHtml(item.title || "Untitled")}</h4>
        </div>
        <div class="opp-card-meta-stack">
          <div class="opp-evidence-counts">
            ${supportsCount > 0 ? `<span class="opp-ev-pill is-supports" title="${supportsCount} supporting discovery">▲ ${supportsCount}</span>` : ""}
            ${contradictsCount > 0 ? `<span class="opp-ev-pill is-contradicts" title="${contradictsCount} contradicting discovery">▼ ${contradictsCount}</span>` : ""}
            ${supportsCount === 0 && contradictsCount === 0 ? `<span class="muted opp-ev-none">No discovery links</span>` : ""}
          </div>
        </div>
      </div>
      ${item.type === "Opportunity" ? `<div class="opp-badges"><span class="opp-type-badge is-opportunity">Opportunity</span></div>` : ""}
      ${item.summary ? `<p class="opp-card-summary">${escapeHtml(item.summary)}</p>` : ""}
    </article>
  `;
}

function renderProblemList(filtered) {
  const listEl = document.getElementById("opp-list");
  const countEl = document.getElementById("opp-stream-count");
  if (countEl) countEl.textContent = String(filtered.length);
  if (!listEl) return;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="opp-empty-state">
        <p><strong>No matching problems or opportunities</strong></p>
        <p class="muted">Adjust your filters or add entries to <code>problems-opportunities.json</code>.</p>
      </div>
    `;
    return;
  }

  const groups = [];
  for (const item of filtered) {
    const last = groups[groups.length - 1];
    if (!last || last.status !== item.status) {
      groups.push({ status: item.status, items: [item] });
    } else {
      last.items.push(item);
    }
  }

  listEl.innerHTML = groups
    .map(
      (group, idx) => `
        <div class="opp-group-header ${idx > 0 ? "has-gap" : ""}">
          <span class="opp-group-label">${escapeHtml(group.status)}</span>
          <span class="opp-group-count">${group.items.length}</span>
        </div>
        ${group.items.map(renderProblemCard).join("")}
      `
    )
    .join("");
}

export function getLinkedIdeasForProblem(problemId, ideas) {
  if (!problemId || !Array.isArray(ideas)) return [];
  return ideas.filter((idea) => Array.isArray(idea?.problemIds) && idea.problemIds.includes(problemId));
}

function renderInspector(selected) {
  const inspectorEl = document.getElementById("opp-inspector");
  if (!inspectorEl) return;

  if (!selected) {
    inspectorEl.innerHTML = `
      <div class="opp-inspector-empty">
        <div class="empty-icon">❖</div>
        <p><strong>Select a Problem or Opportunity</strong></p>
        <p class="muted">Inspect its framing and linked Discovery evidence.</p>
      </div>
    `;
    return;
  }

  const discoveryEntries = Array.isArray(store.discoveryState?.entries)
    ? store.discoveryState.entries
    : [];

  const evidenceHtml = `
    <div class="opp-inspector-section">
      <div class="opp-section-header">
        <h4>Linked Discovery Evidence</h4>
        <span class="tag">${selected.linkedDiscovery.length}</span>
      </div>
      ${
        selected.linkedDiscovery.length > 0
          ? `<div class="opp-evidence-list">
              ${selected.linkedDiscovery
                .map((link) => {
                  const matchedEntry = discoveryEntries.find((e) => e.id === link.discoveryId);
                  const isContradicts = link.relation === "contradicts";
                  return `
                    <div class="opp-evidence-card ${isContradicts ? "is-contradicts" : "is-supports"}">
                      <div class="opp-evidence-top">
                        <span class="opp-ev-pill ${isContradicts ? "is-contradicts" : "is-supports"}">
                          ${isContradicts ? "▼ Contradicts" : "▲ Supports"}
                        </span>
                        ${
                          matchedEntry
                            ? `<button type="button" class="opp-disc-jump-btn" data-open-disc-id="${escapeHtml(matchedEntry.id)}" title="Open in Discovery">
                                ${escapeHtml(matchedEntry.title)} ↗
                              </button>`
                            : `<code class="opp-disc-id">${escapeHtml(link.discoveryId)}</code>`
                        }
                      </div>
                      ${link.note ? `<p class="opp-evidence-note">${escapeHtml(link.note)}</p>` : ""}
                    </div>
                  `;
                })
                .join("")}
            </div>`
          : `<p class="muted">No discovery insights linked yet.</p>`
      }
    </div>
  `;

  const linkedIdeas = getLinkedIdeasForProblem(selected.id, store.ideasState?.ideas || []);
  const linkedIdeasHtml = `
    <div class="opp-inspector-section">
      <div class="opp-section-header">
        <h4>Linked Ideas</h4>
        <span class="tag">${linkedIdeas.length}</span>
      </div>
      ${
        linkedIdeas.length > 0
          ? `<div class="opp-evidence-list">
              ${linkedIdeas
                .map(
                  (idea) => `
                    <div class="opp-idea-card">
                      <div class="opp-evidence-top">
                        <span class="tag">${escapeHtml(idea.status || "New")}</span>
                        <button type="button" class="opp-disc-jump-btn" data-open-idea-id="${escapeHtml(idea.id)}" title="Open in Ideas">
                          ${escapeHtml(idea.title || "Untitled Idea")} ↗
                        </button>
                      </div>
                      ${idea.description ? `<p class="opp-evidence-note">${escapeHtml(idea.description)}</p>` : ""}
                    </div>
                  `
                )
                .join("")}
            </div>`
          : `<p class="muted">No ideas linked yet.</p>`
      }
    </div>
  `;

  inspectorEl.innerHTML = `
    <div class="opp-inspector-body">
      <div class="opp-inspector-meta">
        <div class="opp-badges">
          <span class="opp-type-badge ${selected.type === "Opportunity" ? "is-opportunity" : "is-problem"}">${escapeHtml(selected.type)}</span>
          <span class="opp-status-badge ${statusClass(selected.status)}">${escapeHtml(selected.status)}</span>
          <span class="opp-origin-badge">${escapeHtml(selected.origin)}</span>
        </div>
        <div class="opp-inspector-actions">
          <button type="button" class="btn btn-xs btn-secondary" data-start-idea="${escapeHtml(selected.id)}" title="Start a new Idea linked to this ${escapeHtml(selected.type)}">+ Start Idea</button>
          <code class="opp-id-chip">${escapeHtml(selected.id)}</code>
        </div>
      </div>

      <h3 class="opp-inspector-title">${escapeHtml(selected.title || "Untitled")}</h3>

      <div class="opp-inspector-section">
        <h4>Source</h4>
        <p class="opp-inspector-summary ${selected.source ? "" : "muted"}">${escapeHtml(selected.source || "Not specified")}</p>
      </div>

      <div class="opp-inspector-section">
        <h4>Summary</h4>
        <p class="opp-inspector-summary">${escapeHtml(selected.summary || "No summary provided.")}</p>
      </div>

      ${
        selected.tags.length > 0
          ? `<div class="opp-inspector-section">
              <h4>Tags</h4>
              <div class="opp-tags">${selected.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>
            </div>`
          : ""
      }

      ${evidenceHtml}

      ${linkedIdeasHtml}

      <div class="opp-inspector-timestamps muted">
        <span>Created ${escapeHtml(formatShortDate(selected.createdAt))}</span>
        <span>Updated ${escapeHtml(formatShortDate(selected.updatedAt))}</span>
      </div>
    </div>
  `;
}

export function renderOpportunities() {
  const allProblems = Array.isArray(store.problemsState?.problems)
    ? store.problemsState.problems
    : [];

  renderMetrics(allProblems);
  syncFilterControls();

  const filtered = getFilteredProblems(allProblems);
  if (!filtered.some((p) => p.id === ui.selectedProblemId)) {
    ui.selectedProblemId = filtered[0]?.id || null;
  }

  renderProblemList(filtered);
  const selected = allProblems.find((p) => p.id === ui.selectedProblemId) || null;
  renderInspector(selected);
}

export function bindOpportunitiesEvents() {
  document.getElementById("opp-type-filter")?.addEventListener("change", (e) => {
    ui.problemsTypeFilter = e.target.value;
    renderOpportunities();
  });

  document.getElementById("opp-status-filter")?.addEventListener("change", (e) => {
    ui.problemsStatusFilter = e.target.value;
    renderOpportunities();
  });

  document.getElementById("opp-origin-filter")?.addEventListener("change", (e) => {
    ui.problemsOriginFilter = e.target.value;
    renderOpportunities();
  });

  document.getElementById("btn-clear-opp-filters")?.addEventListener("click", () => {
    ui.problemsTypeFilter = "all";
    ui.problemsStatusFilter = "all";
    ui.problemsOriginFilter = "all";
    ui.searchQuery = "";
    const searchInput = document.getElementById("search-input");
    if (searchInput) searchInput.value = "";
    renderOpportunities();
  });

  const listEl = document.getElementById("opp-list");
  listEl?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-opp-id]");
    if (!card) return;
    ui.selectedProblemId = card.dataset.oppId;
    renderOpportunities();
  });
  listEl?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest("[data-opp-id]");
    if (!card) return;
    e.preventDefault();
    ui.selectedProblemId = card.dataset.oppId;
    renderOpportunities();
  });

  document.getElementById("opp-inspector")?.addEventListener("click", (e) => {
    const startIdeaBtn = e.target.closest("[data-start-idea]");
    if (startIdeaBtn) {
      const probId = startIdeaBtn.dataset.startIdea;
      const problem = (store.problemsState?.problems || []).find((p) => p.id === probId);
      if (problem) opportunitiesHooks.startIdeaFromProblem?.(problem);
      return;
    }
    const discBtn = e.target.closest("[data-open-disc-id]");
    if (discBtn) {
      opportunitiesHooks.openDiscoveryById?.(discBtn.dataset.openDiscId);
      return;
    }
    const ideaBtn = e.target.closest("[data-open-idea-id]");
    if (ideaBtn) {
      opportunitiesHooks.openIdeaById?.(ideaBtn.dataset.openIdeaId);
    }
  });
}
