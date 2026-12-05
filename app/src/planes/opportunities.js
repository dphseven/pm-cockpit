/**
 * @fileoverview Problems & Opportunities Viewer (`problems-opportunities.json`):
 * read-only viewer for customer frictions and unmet needs with Type/Status/Origin
 * filtering, global search, competing-group cross-navigation, and linked Discovery
 * evidence inspection.
 *
 * Guidelines & Agent Considerations:
 * - Keep imports restricted to `../core/*` (never import from `ui/`, `integrations/`, or other `planes/`).
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 * - Hydrates from `GET /data/problems-opportunities.json` when the local data server is active.
 */

import { readDomainStorage, writeDomainStorage } from "../core/env.js";
import { store, ui, PROBLEMS_STORAGE_KEY } from "../core/state.js";
import { escapeHtml } from "../core/utils.js";

export const PROBLEM_TYPES = ["Problem", "Opportunity"];
export const PROBLEM_ORIGINS = ["Customer Discovery", "Internal Stakeholder"];
export const PROBLEM_STATUSES = ["Exploring", "Validated", "Addressed", "Parked"];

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
    status: PROBLEM_STATUSES.includes(safe.status) ? safe.status : "Exploring",
    competingGroupId: String(safe.competingGroupId || "").trim(),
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
  const safe = raw && typeof raw === "object" ? raw : {};
  return {
    problems: Array.isArray(safe.problems) ? safe.problems.map(normalizeProblemItem) : [],
  };
}

export function loadProblems() {
  try {
    const parsed = readDomainStorage("problems", PROBLEMS_STORAGE_KEY);
    if (parsed && typeof parsed === "object") {
      return normalizeProblemsState(parsed);
    }
  } catch (err) {
    console.warn("Could not parse problems storage, starting empty.", err);
  }
  return { problems: [] };
}

export async function hydrateProblemsFromServer() {
  try {
    const resp = await fetch("/data/problems-opportunities.json", { cache: "no-store" });
    if (!resp.ok) return false;
    const parsed = await resp.json();
    if (!parsed || typeof parsed !== "object") return false;
    const normalized = normalizeProblemsState(parsed);
    if (normalized.problems.length > 0 || (store.problemsState?.problems?.length || 0) === 0) {
      store.problemsState = normalized;
      await writeDomainStorage("problems", store.problemsState, PROBLEMS_STORAGE_KEY);
      renderOpportunities();
    }
    return true;
  } catch {
    return false;
  }
}

function getFilteredProblems(allProblems) {
  const query = (ui.searchQuery || "").trim().toLowerCase();
  return allProblems.filter((item) => {
    if (ui.problemsTypeFilter !== "all" && item.type !== ui.problemsTypeFilter) return false;
    if (ui.problemsStatusFilter !== "all" && item.status !== ui.problemsStatusFilter) return false;
    if (ui.problemsOriginFilter !== "all" && item.origin !== ui.problemsOriginFilter) return false;
    if (query) {
      const haystack = [
        item.id,
        item.title,
        item.summary,
        item.type,
        item.origin,
        item.status,
        item.competingGroupId,
        ...item.tags,
        ...item.linkedDiscovery.map((l) => `${l.discoveryId} ${l.note}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function statusClass(status) {
  switch (status) {
    case "Validated":
      return "status-validated";
    case "Exploring":
      return "status-exploring";
    case "Addressed":
      return "status-addressed";
    case "Parked":
      return "status-parked";
    default:
      return "status-exploring";
  }
}

function formatShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function syncFilterPills() {
  document.querySelectorAll("#opp-type-filters [data-opp-type]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.oppType === ui.problemsTypeFilter);
  });
  document.querySelectorAll("#opp-status-filters [data-opp-status]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.oppStatus === ui.problemsStatusFilter);
  });
  document.querySelectorAll("#opp-origin-filters [data-opp-origin]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.oppOrigin === ui.problemsOriginFilter);
  });
  const hasFilters =
    ui.problemsTypeFilter !== "all" ||
    ui.problemsStatusFilter !== "all" ||
    ui.problemsOriginFilter !== "all" ||
    Boolean((ui.searchQuery || "").trim());
  document.getElementById("btn-clear-opp-filters")?.classList.toggle("hidden", !hasFilters);
}

function renderMetrics(allProblems) {
  const total = allProblems.length;
  const validated = allProblems.filter((p) => p.status === "Validated").length;
  const exploring = allProblems.filter((p) => p.status === "Exploring").length;
  const competingGroups = new Set(
    allProblems.map((p) => p.competingGroupId).filter(Boolean)
  ).size;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setText("opp-total-count", total);
  setText("opp-validated-count", validated);
  setText("opp-exploring-count", exploring);
  setText("opp-competing-count", competingGroups);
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

  listEl.innerHTML = filtered
    .map((item) => {
      const isSelected = item.id === ui.selectedProblemId;
      const supportsCount = item.linkedDiscovery.filter((l) => l.relation === "supports").length;
      const contradictsCount = item.linkedDiscovery.filter((l) => l.relation === "contradicts").length;
      const tagsHtml = item.tags
        .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
        .join("");

      return `
        <article class="opp-card ${isSelected ? "is-selected" : ""}" data-opp-id="${escapeHtml(item.id)}" tabindex="0" role="button">
          <div class="opp-card-top">
            <h4 class="opp-card-title">${escapeHtml(item.title || "Untitled")}</h4>
            <span class="opp-card-date muted">${escapeHtml(formatShortDate(item.updatedAt))}</span>
          </div>
          <div class="opp-badges">
            <span class="opp-type-badge ${item.type === "Opportunity" ? "is-opportunity" : "is-problem"}">${escapeHtml(item.type)}</span>
            <span class="opp-status-badge ${statusClass(item.status)}">${escapeHtml(item.status)}</span>
            <span class="opp-origin-badge">${escapeHtml(item.origin)}</span>
            ${item.competingGroupId ? `<span class="opp-competing-badge" title="Competing framing group">⇄ ${escapeHtml(item.competingGroupId)}</span>` : ""}
          </div>
          ${item.summary ? `<p class="opp-card-summary">${escapeHtml(item.summary)}</p>` : ""}
          <div class="opp-card-footer">
            <div class="opp-tags">${tagsHtml}</div>
            <div class="opp-evidence-counts">
              ${supportsCount > 0 ? `<span class="opp-ev-pill is-supports">▲ ${supportsCount} supports</span>` : ""}
              ${contradictsCount > 0 ? `<span class="opp-ev-pill is-contradicts">▼ ${contradictsCount} contradicts</span>` : ""}
              ${supportsCount === 0 && contradictsCount === 0 ? `<span class="muted opp-ev-none">No discovery links</span>` : ""}
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderInspector(allProblems, selected) {
  const inspectorEl = document.getElementById("opp-inspector");
  if (!inspectorEl) return;

  if (!selected) {
    inspectorEl.innerHTML = `
      <div class="opp-inspector-empty">
        <div class="empty-icon">❖</div>
        <p><strong>Select a Problem or Opportunity</strong></p>
        <p class="muted">Inspect its framing, competing alternatives, and linked Discovery evidence.</p>
      </div>
    `;
    return;
  }

  const siblings = selected.competingGroupId
    ? allProblems.filter(
        (p) => p.competingGroupId === selected.competingGroupId && p.id !== selected.id
      )
    : [];

  const discoveryEntries = Array.isArray(store.discoveryState?.entries)
    ? store.discoveryState.entries
    : [];

  const competingHtml = selected.competingGroupId
    ? `
      <div class="opp-inspector-section">
        <div class="opp-section-header">
          <h4>Competing Framings</h4>
          <span class="opp-competing-badge">⇄ ${escapeHtml(selected.competingGroupId)}</span>
        </div>
        ${
          siblings.length > 0
            ? `<div class="opp-competing-list">
                ${siblings
                  .map(
                    (sib) => `
                  <button type="button" class="opp-competing-link" data-jump-opp-id="${escapeHtml(sib.id)}">
                    <div class="opp-competing-link-top">
                      <span class="opp-status-badge ${statusClass(sib.status)}">${escapeHtml(sib.status)}</span>
                      <span class="muted">${escapeHtml(sib.id)}</span>
                    </div>
                    <span class="opp-competing-link-title">${escapeHtml(sib.title)}</span>
                  </button>
                `
                  )
                  .join("")}
              </div>`
            : `<p class="muted">No other items currently share this competing group.</p>`
        }
      </div>
    `
    : "";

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

  inspectorEl.innerHTML = `
    <div class="opp-inspector-body">
      <div class="opp-inspector-meta">
        <div class="opp-badges">
          <span class="opp-type-badge ${selected.type === "Opportunity" ? "is-opportunity" : "is-problem"}">${escapeHtml(selected.type)}</span>
          <span class="opp-status-badge ${statusClass(selected.status)}">${escapeHtml(selected.status)}</span>
          <span class="opp-origin-badge">${escapeHtml(selected.origin)}</span>
        </div>
        <code class="opp-id-chip">${escapeHtml(selected.id)}</code>
      </div>

      <h3 class="opp-inspector-title">${escapeHtml(selected.title || "Untitled")}</h3>

      <div class="opp-inspector-section">
        <h4>Framing Summary</h4>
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

      ${competingHtml}
      ${evidenceHtml}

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
  syncFilterPills();

  const filtered = getFilteredProblems(allProblems);
  if (!filtered.some((p) => p.id === ui.selectedProblemId)) {
    ui.selectedProblemId = filtered[0]?.id || null;
  }

  renderProblemList(filtered);
  const selected = allProblems.find((p) => p.id === ui.selectedProblemId) || null;
  renderInspector(allProblems, selected);
}

export function bindOpportunitiesEvents() {
  document.getElementById("opp-type-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-opp-type]");
    if (!btn) return;
    ui.problemsTypeFilter = btn.dataset.oppType;
    renderOpportunities();
  });

  document.getElementById("opp-status-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-opp-status]");
    if (!btn) return;
    ui.problemsStatusFilter = btn.dataset.oppStatus;
    renderOpportunities();
  });

  document.getElementById("opp-origin-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-opp-origin]");
    if (!btn) return;
    ui.problemsOriginFilter = btn.dataset.oppOrigin;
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
    const jumpBtn = e.target.closest("[data-jump-opp-id]");
    if (jumpBtn) {
      ui.selectedProblemId = jumpBtn.dataset.jumpOppId;
      renderOpportunities();
      return;
    }
    const discBtn = e.target.closest("[data-open-disc-id]");
    if (discBtn) {
      opportunitiesHooks.openDiscoveryById?.(discBtn.dataset.openDiscId);
    }
  });
}
