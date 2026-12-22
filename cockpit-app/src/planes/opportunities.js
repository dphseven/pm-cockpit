/**
 * @fileoverview Problems & Opportunities Viewer (`problems-opportunities.json`):
 * read-only viewer for customer frictions and unmet needs with Type/Status/Origin
 * filtering, global search, and linked Discovery evidence inspection.
 *
 * Guidelines & Agent Considerations:
 * - Never import from other `planes/` or `integrations/`. May import from `../core/*` and shared `../ui/lineageTimeline.js`.
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 * - Hydrates from `GET /data/problems-opportunities.json` when the local data server is active.
 */

import { commandClient } from "../core/commandClient.js";
import { resolveUpstreamLineage } from "../core/lineage.js";
import { store, ui, els } from "../core/state.js";
import { escapeHtml, copyTextWithFeedback } from "../core/utils.js";
import { sanitizeTodoHtml, stripHtml, plainTextToHtml, attachRichTextBehaviors } from "../core/richText.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";
import { renderLineageTimelineHtml, handleLineageTimelineClick } from "../ui/lineageTimeline.js";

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

export function normalizeProblemItem(item) {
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
    linkedIntentIds: Array.isArray(safe.linkedIntentIds)
      ? Array.from(new Set(safe.linkedIntentIds.map((id) => String(id || "").trim()).filter(Boolean)))
      : [],
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [],
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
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
    const parsed = await commandClient.getCollection("problems");
    if (Array.isArray(parsed)) {
      return normalizeProblemsState(parsed);
    }
  } catch (err) {
    console.warn("Could not load problems collection, starting empty.", err);
  }
  return { problems: [] };
}

export async function hydrateProblemsFromServer() {
  try {
    const parsed = await commandClient.getCollection("problems");
    if (!Array.isArray(parsed)) return false;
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

export function getFilteredProblems(allProblems) {
  const list = Array.isArray(allProblems) ? allProblems : [];
  const query = (ui.searchQuery || "").trim().toLowerCase();
  const showAddressed = Boolean(ui.problemsShowAddressed);
  const typeFilter = ui.problemsTypeFilter || "all";
  const statusFilter = ui.problemsStatusFilter || "all";
  const originFilter = ui.problemsOriginFilter || "all";

  return list
    .filter((item) => {
      if (typeFilter !== "all" && item.type !== typeFilter) return false;
      if (statusFilter !== "all") {
        if (item.status !== statusFilter) return false;
      } else if (!query) {
        if (item.status === "Parked") return false;
        if (item.status === "Addressed" && !showAddressed) return false;
      }
      if (originFilter !== "all" && item.origin !== originFilter) return false;
      if (query) {
        const haystack = [
          item.id,
          item.title,
          stripHtml(item.summary || ""),
          item.type,
          item.origin,
          item.source,
          item.status,
          ...(item.tags || []),
          ...(item.linkedDiscovery || []).map((l) => `${l.discoveryId} ${l.note}`),
          ...(item.linkedIntentIds || []),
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

function syncFilterControls(allProblems = store.problemsState?.problems || []) {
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
  const toggleAddressedBtn = document.getElementById("btn-toggle-show-addressed");
  if (toggleAddressedBtn) {
    const addressedCount = (Array.isArray(allProblems) ? allProblems : []).filter(
      (p) => p && p.status === "Addressed"
    ).length;
    const active = Boolean(ui.problemsShowAddressed);
    toggleAddressedBtn.textContent = `Show Addressed (${addressedCount})`;
    toggleAddressedBtn.classList.toggle("active", active);
    toggleAddressedBtn.setAttribute("aria-pressed", active ? "true" : "false");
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

function formatProblemHeaderLabel(item) {
  const scope = item?.origin === "Internal Stakeholder" ? "Internal" : "Customer";
  const kind = item?.type === "Opportunity" ? "Opportunity" : "Problem";
  return `${scope} ${kind}`;
}

function renderProblemCard(item) {
  const isSelected = item.id === ui.selectedProblemId;
  const supportsCount = item.linkedDiscovery.filter((l) => l.relation === "supports").length;
  const contradictsCount = item.linkedDiscovery.filter((l) => l.relation === "contradicts").length;
  const originClass =
    item.origin === "Internal Stakeholder" ? "origin-internal" : "origin-customer";
  const originTextClass =
    item.origin === "Internal Stakeholder" ? "is-internal" : "is-customer";
  const headerLabel = formatProblemHeaderLabel(item);

  return `
    <article class="opp-card ${originClass} ${isSelected ? "is-selected" : ""}" data-opp-id="${escapeHtml(item.id)}" tabindex="0" role="button">
      <div class="opp-card-top">
        <div class="opp-card-title-wrap">
          <span class="opp-origin-text ${originTextClass}">${escapeHtml(headerLabel)}</span>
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
      ${item.summary ? `<div class="opp-card-summary">${sanitizeTodoHtml(plainTextToHtml(item.summary))}</div>` : ""}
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
        <h4>Linked Solutions</h4>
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
                        <button type="button" class="opp-disc-jump-btn" data-open-idea-id="${escapeHtml(idea.id)}" title="Open in Solutions">
                          ${escapeHtml(idea.title || "Untitled Solution")} ↗
                        </button>
                      </div>
                      ${idea.description ? `<div class="opp-evidence-note">${sanitizeTodoHtml(plainTextToHtml(idea.description))}</div>` : ""}
                    </div>
                  `
                )
                .join("")}
            </div>`
          : `<p class="muted">No solutions linked yet.</p>`
      }
    </div>
  `;

  const linkedIntentIds = Array.isArray(selected.linkedIntentIds) ? selected.linkedIntentIds : [];
  const intentsList = Array.isArray(store.state?.intents) ? store.state.intents : [];
  const linkedIntentsHtml =
    linkedIntentIds.length > 0
      ? `
        <div class="opp-inspector-section">
          <div class="opp-section-header">
            <h4>Linked Intents</h4>
            <span class="tag">${linkedIntentIds.length}</span>
          </div>
          <div class="opp-evidence-list">
            ${linkedIntentIds
              .map((intentId) => {
                const matchedIntent = intentsList.find((it) => it && it.id === intentId);
                const label = matchedIntent?.title ? `${matchedIntent.title} ↗` : `${intentId} ↗`;
                return `
                  <div class="opp-idea-card">
                    <div class="opp-evidence-top">
                      ${matchedIntent?.status ? `<span class="tag">${escapeHtml(matchedIntent.status)}</span>` : ""}
                      <button type="button" class="opp-disc-jump-btn" data-open-intent-id="${escapeHtml(intentId)}" title="Open in Intent">
                        ${escapeHtml(label)}
                      </button>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `
      : "";

  const lineageHtml = `
    <div class="opp-inspector-section" id="opp-inspector-lineage">
      ${renderLineageTimelineHtml(
        resolveUpstreamLineage("problem", selected.id, {
          discoveryEntries,
          problems: store.problemsState?.problems || [],
          ideas: store.ideasState?.ideas || [],
          intents: intentsList,
        }),
        { embedded: true }
      )}
    </div>
  `;

  const selectedOriginTextClass =
    selected.origin === "Internal Stakeholder" ? "is-internal" : "is-customer";
  const selectedHeaderLabel = formatProblemHeaderLabel(selected);

  inspectorEl.innerHTML = `
    <div class="opp-inspector-body">
      <div class="opp-inspector-meta">
        <div class="opp-badges">
          <span class="opp-status-badge ${statusClass(selected.status)}">${escapeHtml(selected.status)}</span>
        </div>
        <div class="opp-inspector-actions">
          ${
            selected.status === "Addressed"
              ? `<button type="button" class="btn btn-xs btn-secondary" data-reopen-opp="${escapeHtml(selected.id)}" title="Re-open this addressed problem">Re-open Problem</button>`
              : ""
          }
          <button type="button" class="btn btn-xs btn-secondary" data-start-idea="${escapeHtml(selected.id)}" title="Start a new Solution linked to this ${escapeHtml(selected.type)}">+ Start Solution</button>
          <button type="button" class="btn btn-xs btn-secondary" data-edit-opp="${escapeHtml(selected.id)}" title="Edit this ${escapeHtml(selected.type)}">Edit</button>
          <button type="button" class="btn btn-xs btn-danger" data-delete-opp="${escapeHtml(selected.id)}" title="Delete this ${escapeHtml(selected.type)}">Delete</button>
          <code class="opp-id-chip">${escapeHtml(selected.id)}</code>
        </div>
      </div>

      <span class="opp-origin-text ${selectedOriginTextClass}">${escapeHtml(selectedHeaderLabel)}</span>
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

      ${linkedIntentsHtml}

      ${lineageHtml}

      <div class="opp-inspector-timestamps muted">
        <span>Created ${escapeHtml(formatShortDate(selected.createdAt))}</span>
        <span>Updated ${escapeHtml(formatShortDate(selected.updatedAt))}</span>
      </div>
    </div>
  `;
}

export async function reopenProblem(problemId) {
  if (!problemId) return null;
  const problems = Array.isArray(store.problemsState?.problems) ? [...store.problemsState.problems] : [];
  const idx = problems.findIndex((p) => p && p.id === problemId);
  if (idx < 0) return null;
  const problem = problems[idx];
  try {
    const updated = await commandClient.patchItem("problems", problem.id, {
      status: "Validated",
      expectedUpdatedAt: typeof problem.updatedAt === "string" ? problem.updatedAt : "",
    });
    const normalized = normalizeProblemItem({
      ...problem,
      ...(updated && typeof updated === "object" ? updated : {}),
      linkedIntentIds: Array.isArray(updated?.linkedIntentIds)
        ? updated.linkedIntentIds
        : problem.linkedIntentIds,
    });
    problems[idx] = normalized;
    store.problemsState = { ...store.problemsState, problems };
    renderOpportunities();
    return normalized;
  } catch (err) {
    console.warn("Could not re-open problem:", err);
    return null;
  }
}

export function buildGeminiOpportunitiesPrompt(problems, context = {}) {
  const list = Array.isArray(problems) ? problems : [];
  const discoveryEntries = Array.isArray(context.discoveryEntries) ? context.discoveryEntries : [];
  const discoveryById = new Map(discoveryEntries.map((d) => [d.id, d]));

  const activeFilters = [];
  if (context.typeFilter && context.typeFilter !== "all") activeFilters.push(`Type: ${context.typeFilter}`);
  if (context.statusFilter && context.statusFilter !== "all") {
    activeFilters.push(`Status: ${context.statusFilter}`);
  } else if (context.showAddressed) {
    activeFilters.push("Status: Open + Addressed");
  }
  if (context.originFilter && context.originFilter !== "all") {
    activeFilters.push(`Origin: ${context.originFilter}`);
  }
  if (context.search) activeFilters.push(`Search: "${context.search}"`);
  const filterLine = activeFilters.length ? activeFilters.join(" | ") : "All open Problems & Opportunities";

  const itemsBlock = list.length
    ? list
        .map((item, idx) => {
          const summaryText = stripHtml(item.summary || "").trim() || "(none)";
          const tags = (item.tags || []).map((t) => `#${t}`).join(", ");
          const evidenceLines = (item.linkedDiscovery || []).map((link) => {
            const d = discoveryById.get(link.discoveryId);
            const label = d ? `${d.title} (${d.date}, ${d.persona})` : link.discoveryId;
            const note = link.note ? ` [Note: ${link.note}]` : "";
            return `     * [${link.relation || "supports"}] ${label}${note}`;
          });
          return [
            `${idx + 1}. **${item.title}** (\`${item.id}\`) — ${item.type} · ${item.status} · ${item.origin}`,
            ...(item.source ? [`   - Source: ${item.source}`] : []),
            `   - Summary: ${summaryText}`,
            ...(tags ? [`   - Tags: ${tags}`] : []),
            `   - Linked Discovery (${evidenceLines.length}):${evidenceLines.length ? "" : " None"}`,
            ...evidenceLines,
          ].join("\n");
        })
        .join("\n\n")
    : "(No matching problems or opportunities currently visible.)";

  return [
    "You are my Product Discovery synthesis partner. Analyze these visible Problems & Opportunities in aggregate:",
    "1. **Themes & Clusters**: Group related items into clear overarching themes.",
    "2. **Duplicates & Overlaps**: Identify overlapping or duplicate Problems/Opportunities that should be consolidated, and suggest a canonical title and summary for each group (preserving all item IDs).",
    "3. **Top Priorities by Evidence**: Highlight the highest-signal problems and opportunities based on supporting discovery evidence and frequency.",
    "4. **Gaps & Contradictions**: Note any conflicting evidence, weakly supported items, or missing discovery questions.",
    "",
    `Active View Filters: ${filterLine}`,
    `Visible Problems & Opportunities (${list.length}):`,
    "",
    itemsBlock,
  ].join("\n");
}

export function renderOpportunities() {
  const allProblems = Array.isArray(store.problemsState?.problems)
    ? store.problemsState.problems
    : [];

  renderMetrics(allProblems);
  syncFilterControls(allProblems);

  const filtered = getFilteredProblems(allProblems);
  if (!filtered.some((p) => p.id === ui.selectedProblemId)) {
    ui.selectedProblemId = filtered[0]?.id || null;
  }

  renderProblemList(filtered);
  const selected = allProblems.find((p) => p.id === ui.selectedProblemId) || null;
  renderInspector(selected);
}

export function openProblemById(problemId) {
  if (!problemId) return;
  ui.searchQuery = "";
  const searchEl = els.searchInput || document.getElementById("intent-search");
  if (searchEl) searchEl.value = "";
  const target = (store.problemsState?.problems || []).find((p) => p && p.id === problemId);
  ui.problemsTypeFilter = "all";
  ui.problemsOriginFilter = "all";
  if (target?.status === "Addressed") {
    ui.problemsStatusFilter = "all";
    ui.problemsShowAddressed = true;
  } else if (target?.status === "Parked") {
    ui.problemsStatusFilter = "Parked";
  } else {
    ui.problemsStatusFilter = "all";
  }
  ui.selectedProblemId = problemId;
  renderOpportunities();
}

export function closeProblemModal() {
  document.getElementById("opp-edit-modal")?.classList.add("hidden");
}

export function openProblemModal(item = null) {
  const modal = document.getElementById("opp-edit-modal");
  const heading = document.getElementById("opp-edit-modal-title");
  const idInput = document.getElementById("opp-form-id");
  const titleInput = document.getElementById("opp-form-title");
  const typeInput = document.getElementById("opp-form-type");
  const statusInput = document.getElementById("opp-form-status");
  const originInput = document.getElementById("opp-form-origin");
  const sourceInput = document.getElementById("opp-form-source");
  const summaryInput = document.getElementById("opp-form-summary");
  const tagsInput = document.getElementById("opp-form-tags");
  const errEl = document.getElementById("opp-form-error");

  const isEdit = Boolean(item && item.id);
  if (heading) heading.textContent = isEdit ? "Edit Problem / Opportunity" : "Add Problem / Opportunity";
  if (idInput) idInput.value = isEdit ? item.id : "";
  if (titleInput) titleInput.value = item?.title || "";
  if (typeInput) typeInput.value = PROBLEM_TYPES.includes(item?.type) ? item.type : "Problem";
  if (statusInput) statusInput.value = PROBLEM_STATUSES.includes(item?.status) ? item.status : "New";
  if (originInput) originInput.value = PROBLEM_ORIGINS.includes(item?.origin) ? item.origin : "Customer Discovery";
  if (sourceInput) sourceInput.value = item?.source || "";
  if (summaryInput) summaryInput.innerHTML = sanitizeTodoHtml(plainTextToHtml(item?.summary || ""));
  if (tagsInput) tagsInput.value = Array.isArray(item?.tags) ? item.tags.join(", ") : "";
  if (errEl) errEl.textContent = "";

  modal?.classList.remove("hidden");
  titleInput?.focus();
}

export function bindOpportunitiesEvents() {
  const oppSummaryEditor = document.getElementById("opp-form-summary");
  if (oppSummaryEditor) {
    attachRichTextBehaviors(oppSummaryEditor);
  }
  document.getElementById("btn-add-opp")?.addEventListener("click", () => {
    openProblemModal(null);
  });
  document.getElementById("btn-close-opp-edit")?.addEventListener("click", closeProblemModal);
  document.getElementById("btn-cancel-opp-edit")?.addEventListener("click", closeProblemModal);
  document.getElementById("opp-edit-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "opp-edit-modal") closeProblemModal();
  });

  document.getElementById("opp-edit-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("opp-form-id")?.value.trim();
    const title = document.getElementById("opp-form-title")?.value.trim();
    const type = document.getElementById("opp-form-type")?.value || "Problem";
    const status = document.getElementById("opp-form-status")?.value || "New";
    const origin = document.getElementById("opp-form-origin")?.value || "Customer Discovery";
    const source = document.getElementById("opp-form-source")?.value.trim() || "";
    const summaryEl = document.getElementById("opp-form-summary");
    const cleanSummary = summaryEl ? sanitizeTodoHtml(summaryEl.innerHTML) : "";
    const summary = stripHtml(cleanSummary).trim() || cleanSummary.includes("<img") ? cleanSummary : "";
    const tags = String(document.getElementById("opp-form-tags")?.value || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const errEl = document.getElementById("opp-form-error");

    if (!title) {
      if (errEl) errEl.textContent = "Title is required.";
      return;
    }

    const problems = Array.isArray(store.problemsState?.problems) ? [...store.problemsState.problems] : [];

    if (id) {
      const idx = problems.findIndex((p) => p.id === id);
      if (idx >= 0) {
        const existing = problems[idx];
        const expectedUpdatedAt = typeof existing.updatedAt === "string" ? existing.updatedAt : "";
        const patchFields = { title, type, status, origin, source, summary, tags };
        try {
          const updated = await commandClient.patchItem("problems", id, {
            ...patchFields,
            expectedUpdatedAt,
          });
          problems[idx] = normalizeProblemItem({
            ...existing,
            ...(updated && typeof updated === "object" ? updated : {}),
          });
          ui.selectedProblemId = problems[idx].id;
        } catch (err) {
          if (errEl) errEl.textContent = err?.message || "Could not update item.";
          return;
        }
      }
    } else {
      const payload = {
        id: `prob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        title,
        type,
        status,
        origin,
        source,
        summary,
        tags,
        linkedDiscovery: [],
      };
      try {
        const created = normalizeProblemItem(await commandClient.createItem("problems", payload));
        problems.unshift(created);
        ui.selectedProblemId = created.id;
        if (ui.problemsTypeFilter !== "all" && ui.problemsTypeFilter !== created.type) ui.problemsTypeFilter = "all";
        if (ui.problemsStatusFilter !== "all" && ui.problemsStatusFilter !== created.status) ui.problemsStatusFilter = "all";
        if (ui.problemsOriginFilter !== "all" && ui.problemsOriginFilter !== created.origin) ui.problemsOriginFilter = "all";
      } catch (err) {
        if (errEl) errEl.textContent = err?.message || "Could not create item.";
        return;
      }
    }

    store.problemsState = { problems };
    closeProblemModal();
    renderOpportunities();
  });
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

  document.getElementById("btn-toggle-show-addressed")?.addEventListener("click", () => {
    ui.problemsShowAddressed = !ui.problemsShowAddressed;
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

  document.getElementById("btn-copy-gemini-opps")?.addEventListener("click", (e) => {
    const filtered = getFilteredProblems(store.problemsState?.problems || []);
    const prompt = buildGeminiOpportunitiesPrompt(filtered, {
      typeFilter: ui.problemsTypeFilter,
      statusFilter: ui.problemsStatusFilter,
      originFilter: ui.problemsOriginFilter,
      showAddressed: ui.problemsShowAddressed,
      search: ui.searchQuery,
      discoveryEntries: store.discoveryState?.entries || [],
    });
    copyTextWithFeedback(prompt, e.currentTarget);
    window.open("https://gemini.google.com/app", "_blank", "noopener,noreferrer");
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
    if (
      e.target.closest("#opp-inspector-lineage") &&
      handleLineageTimelineClick(e, {
        openDiscoveryById: opportunitiesHooks.openDiscoveryById,
        openProblemById,
        openIdeaById: opportunitiesHooks.openIdeaById,
        openIntentById: opportunitiesHooks.openIntentById,
      })
    ) {
      return;
    }
    const reopenBtn = e.target.closest("[data-reopen-opp]");
    if (reopenBtn) {
      reopenProblem(reopenBtn.dataset.reopenOpp);
      return;
    }
    const startIdeaBtn = e.target.closest("[data-start-idea]");
    if (startIdeaBtn) {
      const probId = startIdeaBtn.dataset.startIdea;
      const problem = (store.problemsState?.problems || []).find((p) => p.id === probId);
      if (problem) opportunitiesHooks.startIdeaFromProblem?.(problem);
      return;
    }
    const editOppBtn = e.target.closest("[data-edit-opp]");
    if (editOppBtn) {
      const probId = editOppBtn.dataset.editOpp;
      const problem = (store.problemsState?.problems || []).find((p) => p.id === probId);
      if (problem) openProblemModal(problem);
      return;
    }
    const deleteOppBtn = e.target.closest("[data-delete-opp]");
    if (deleteOppBtn) {
      const probId = deleteOppBtn.dataset.deleteOpp;
      const problem = (store.problemsState?.problems || []).find((p) => p.id === probId);
      if (!problem) return;
      openConfirmDeleteModal({
        title: `Delete ${problem.type || "Problem"}`,
        message: `Delete "${problem.title || "this item"}"? This cannot be undone.`,
        onConfirm: async () => {
          try {
            await commandClient.deleteItem("problems", probId);
            store.problemsState.problems = (store.problemsState?.problems || []).filter((p) => p.id !== probId);
            if (ui.selectedProblemId === probId) ui.selectedProblemId = null;
            renderOpportunities();
          } catch (err) {
            console.warn("Could not delete problem:", err);
          }
        },
      });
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
      return;
    }
    const intentBtn = e.target.closest("[data-open-intent-id]");
    if (intentBtn) {
      opportunitiesHooks.openIntentById?.(intentBtn.dataset.openIntentId);
    }
  });
}
