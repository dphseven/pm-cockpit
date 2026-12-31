/**
 * @fileoverview Objectives & Opportunity-Solution Tree (OST) plane (`objectives` collection):
 * minimalist breadth view pairing lightweight Objectives with Problem/Opportunity → Solution
 * branches, orphan trays, and a fixed overlay slide-over Provenance + Evidence inspector.
 *
 * Guidelines & Agent Considerations:
 * - Never import from other `planes/` or `integrations/`. May import from `../core/*` and shared `../ui/lineageTimeline.js`.
 * - Always escape dynamic text with `escapeHtml()` before HTML interpolation.
 * - Single-owner links: `linkedProblemIds` and `linkedIntentIds` live exclusively on `Objective`.
 *   Deleting an Objective leaves linked Problems/Opportunities and Intents intact (orphaned).
 */

import { commandClient } from "../core/commandClient.js";
import { buildLineageIndex, getProvenanceChain, getEvidenceGroups } from "../core/lineage.js";
import { store, ui, getBootState } from "../core/state.js";
import { escapeHtml } from "../core/utils.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";
import { renderProvenanceEvidenceHtml, handleLineageTimelineClick } from "../ui/lineageTimeline.js";

let objectivesHooks = {};
let activeInspectorTarget = null; // { type: "objective"|"problem"|"idea"|"intent", id: string } | null
let unassignedTrayOpen = true;
let unlinkedIntentsTrayOpen = true;
let highlightTarget = null; // { type: string, id: string } | null
let highlightTimer = null;

export function registerObjectivesHooks(hooks) {
  objectivesHooks = hooks || {};
}

function normalizeKeyResult(kr, idx) {
  const safe = kr && typeof kr === "object" ? kr : {};
  return {
    id: String(safe.id || `kr-${idx + 1}`).trim(),
    label: String(safe.label || "").trim(),
    status: typeof safe.status === "string" ? safe.status.trim() : "",
  };
}

function normalizeObjective(raw) {
  const safe = raw && typeof raw === "object" ? raw : {};
  const linkedProblemIds = Array.isArray(safe.linkedProblemIds)
    ? Array.from(new Set(safe.linkedProblemIds.filter((id) => typeof id === "string" && id.trim())))
    : [];
  const linkedIntentIds = Array.isArray(safe.linkedIntentIds)
    ? Array.from(new Set(safe.linkedIntentIds.filter((id) => typeof id === "string" && id.trim())))
    : [];
  const keyResults = Array.isArray(safe.keyResults)
    ? safe.keyResults.map(normalizeKeyResult).filter((kr) => kr.label)
    : [];
  const tags = Array.isArray(safe.tags)
    ? Array.from(new Set(safe.tags.filter((t) => typeof t === "string" && t.trim())))
    : [];
  return {
    id: String(safe.id || "").trim(),
    title: String(safe.title || "").trim(),
    summary: String(safe.summary || "").trim(),
    keyResults,
    linkedProblemIds,
    linkedIntentIds,
    tags,
    createdAt: typeof safe.createdAt === "string" ? safe.createdAt : "",
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
  };
}

export async function loadObjectives() {
  try {
    const data = await commandClient.getCollection("objectives");
    const list = Array.isArray(data) ? data.map(normalizeObjective).filter((o) => o.id) : [];
    return { objectives: list };
  } catch {
    return { objectives: [] };
  }
}

function getCollapsedSet() {
  if (!Array.isArray(ui.collapsedObjectiveIds)) ui.collapsedObjectiveIds = [];
  return new Set(ui.collapsedObjectiveIds);
}

function toggleCollapsedObjective(id) {
  const set = getCollapsedSet();
  if (set.has(id)) {
    set.delete(id);
  } else {
    set.add(id);
  }
  ui.collapsedObjectiveIds = Array.from(set);
}

function formatObjectiveExceptions(probs, index, evCounts) {
  if (!Array.isArray(probs) || probs.length === 0) return "";
  const pills = [];
  if (evCounts && evCounts.contradicts > 0) {
    pills.push(
      `<span class="ost-exc-pill is-contradicts">▼ ${evCounts.contradicts} contradicting</span>`
    );
  }
  if (!evCounts || evCounts.total === 0) {
    pills.push(`<span class="ost-exc-pill">No discovery</span>`);
  }
  const hasAnySolution = probs.some((p) => (index.ideaIdsByProblemId.get(p.id) || []).length > 0);
  if (!hasAnySolution) {
    pills.push(`<span class="ost-exc-pill">No solutions</span>`);
  }
  if (pills.length === 0) return "";
  return `<div class="ost-exc-pills">${pills.join("")}</div>`;
}

function formatEvidenceRollup(counts) {
  if (!counts || counts.total === 0) {
    return `<span class="ost-evidence-count is-empty">No evidence</span>`;
  }
  const parts = [];
  if (counts.supports > 0) parts.push(`<span class="ost-ev-up">▲ ${counts.supports}</span>`);
  if (counts.contradicts > 0) parts.push(`<span class="ost-ev-down">▼ ${counts.contradicts}</span>`);
  if (counts.context > 0 && parts.length === 0) {
    parts.push(`<span class="ost-ev-ctx">${counts.context} context</span>`);
  }
  return `<span class="ost-evidence-count">${parts.join(" ")}</span>`;
}

function matchesSearch(textParts, query) {
  if (!query) return true;
  const hay = textParts.filter(Boolean).join(" ").toLowerCase();
  return hay.includes(query);
}

function getLineageIndex() {
  return buildLineageIndex({
    objectives: store.objectivesState?.objectives || [],
    problems: store.problemsState?.problems || [],
    discovery: store.discoveryState?.entries || [],
    ideas: store.ideasState?.ideas || [],
    intents: store.state?.intents || [],
  });
}

function renderSolutionCardHtml(idea, probId, index) {
  const parentCount = Array.isArray(idea.problemIds)
    ? new Set(idea.problemIds.filter((pid) => typeof pid === "string" && pid)).size
    : 0;
  const otherParents = Math.max(0, parentCount - 1);
  const intentIds = index.intentIdsByIdeaId.get(idea.id) || [];
  const linkedIntents = intentIds
    .map((iid) => index.intentsById.get(iid))
    .filter(Boolean);
  const isHighlighted = highlightTarget?.type === "idea" && highlightTarget?.id === idea.id;
  const isActive = activeInspectorTarget?.type === "idea" && activeInspectorTarget?.id === idea.id;

  return `
    <button
      type="button"
      class="ost-solution-card${isHighlighted ? " is-highlighted" : ""}${isActive ? " is-selected" : ""}"
      data-ost-inspect-type="idea"
      data-ost-inspect-id="${escapeHtml(idea.id)}"
      data-ost-node="idea:${escapeHtml(idea.id)}"
      data-ost-parent-prob="${escapeHtml(probId)}"
    >
      <div class="ost-card-meta">
        <span class="ost-kind-badge is-solution">SOLUTION</span>
        ${otherParents > 0 ? `<span class="ost-shared-chip">Also in ${otherParents} other</span>` : ""}
      </div>
      <div class="ost-card-title">${escapeHtml(idea.title || "Untitled solution")}</div>
      ${
        linkedIntents.length > 0
          ? `<div class="ost-card-chips">${linkedIntents
              .map(
                (it) =>
                  `<span class="ost-intent-chip" title="${escapeHtml(it.title || "")}">→ Intent: ${escapeHtml(it.title || it.id)}</span>`
              )
              .join("")}</div>`
          : ""
      }
    </button>
  `.trim();
}

function renderProblemBranchHtml(prob, index) {
  const isOpp = prob.type === "Opportunity";
  const ev = getEvidenceGroups("problem", prob.id, index);
  const objCount = (index.objectiveIdsByProblemId.get(prob.id) || []).length;
  const ideaIds = index.ideaIdsByProblemId.get(prob.id) || [];
  const ideas = ideaIds.map((iid) => index.ideasById.get(iid)).filter(Boolean);
  const isHighlighted = highlightTarget?.type === "problem" && highlightTarget?.id === prob.id;
  const isActive = activeInspectorTarget?.type === "problem" && activeInspectorTarget?.id === prob.id;

  return `
    <div class="ost-branch" data-ost-branch="${escapeHtml(prob.id)}">
      <button
        type="button"
        class="ost-problem-card ${isOpp ? "is-opportunity" : "is-problem"}${isHighlighted ? " is-highlighted" : ""}${isActive ? " is-selected" : ""}"
        data-ost-inspect-type="problem"
        data-ost-inspect-id="${escapeHtml(prob.id)}"
        data-ost-node="problem:${escapeHtml(prob.id)}"
      >
        <div class="ost-card-meta">
          <span class="ost-kind-badge ${isOpp ? "is-opportunity" : "is-problem"}">${isOpp ? "OPPORTUNITY" : "PROBLEM"}</span>
          ${formatEvidenceRollup(ev.counts)}
        </div>
        <div class="ost-card-title">${escapeHtml(prob.title || "Untitled")}</div>
        ${objCount > 1 ? `<div class="ost-card-chips"><span class="ost-shared-chip">In ${objCount} objectives</span></div>` : ""}
      </button>
      <div class="ost-solutions-stack">
        ${
          ideas.length > 0
            ? ideas.map((idea) => renderSolutionCardHtml(idea, prob.id, index)).join("")
            : `<div class="ost-empty-solution">No solutions explored yet</div>`
        }
      </div>
    </div>
  `.trim();
}

function renderObjectiveBandHtml(obj, index, collapsedSet) {
  const isCollapsed = collapsedSet.has(obj.id);
  const ev = getEvidenceGroups("objective", obj.id, index);
  const probIds = obj.linkedProblemIds || [];
  const probs = probIds.map((pid) => index.problemsById.get(pid)).filter(Boolean);
  const isHighlighted = highlightTarget?.type === "objective" && highlightTarget?.id === obj.id;
  const isActive = activeInspectorTarget?.type === "objective" && activeInspectorTarget?.id === obj.id;

  return `
    <section
      class="ost-objective-band${isCollapsed ? " is-collapsed" : ""}${isHighlighted ? " is-highlighted" : ""}${isActive ? " is-selected" : ""}"
      data-ost-objective-id="${escapeHtml(obj.id)}"
      data-ost-node="objective:${escapeHtml(obj.id)}"
    >
      <header
        class="ost-objective-header"
        data-ost-toggle-obj="${escapeHtml(obj.id)}"
        role="button"
        tabindex="0"
        aria-expanded="${isCollapsed ? "false" : "true"}"
        title="${isCollapsed ? "Click to expand" : "Click to collapse"}"
      >
        <div class="ost-objective-main">
          <div class="ost-objective-topline">
            <span class="ost-kind-badge is-objective">OBJECTIVE</span>
          </div>
          <h3 class="ost-objective-title">${escapeHtml(obj.title || "Untitled objective")}</h3>
          ${obj.summary ? `<p class="ost-objective-summary">${escapeHtml(obj.summary)}</p>` : ""}
          ${
            obj.keyResults.length > 0
              ? `<div class="ost-kr-pills">${obj.keyResults
                  .map((kr) => `<span class="ost-kr-pill">${escapeHtml(kr.label)}</span>`)
                  .join("")}</div>`
              : ""
          }
        </div>
        <div class="ost-objective-aside">
          ${formatObjectiveExceptions(probs, index, ev.counts)}
          <button
            type="button"
            class="btn btn-secondary btn-sm ost-inspect-btn"
            data-ost-inspect-type="objective"
            data-ost-inspect-id="${escapeHtml(obj.id)}"
          >Inspect</button>
        </div>
      </header>
      ${
        isCollapsed
          ? ""
          : `<div class="ost-branches-grid">${
              probs.length > 0
                ? probs.map((p) => renderProblemBranchHtml(p, index)).join("")
                : `<div class="ost-empty-branch">No problems or opportunities linked yet. Click <strong>Inspect</strong> to link some.</div>`
            }</div>`
      }
    </section>
  `.trim();
}

function renderInspectorDrawerHtml(index) {
  if (!activeInspectorTarget) return "";
  const { type, id } = activeInspectorTarget;
  const prov = getProvenanceChain(type, id, index);
  const ev = getEvidenceGroups(type, id, index);
  const currentNode = prov.nodes.find((n) => n.isCurrent);
  const headerTitle = currentNode?.title || id;

  let editorHtml = "";
  if (type === "objective") {
    const obj = index.objectivesById.get(id);
    if (obj) {
      const allProblems = store.problemsState?.problems || [];
      const allIntents = store.state?.intents || [];
      const linkedProbSet = new Set(obj.linkedProblemIds || []);
      const linkedIntentSet = new Set(obj.linkedIntentIds || []);
      const canWrite = getBootState() === "READY";
      const disabledAttr = canWrite ? "" : " disabled";

      editorHtml = `
        <form id="ost-obj-edit-form" class="ost-obj-edit-form" data-obj-id="${escapeHtml(obj.id)}">
          <div class="field-group">
            <label for="ost-obj-title">Title</label>
            <input id="ost-obj-title" type="text" value="${escapeHtml(obj.title)}" required${disabledAttr} />
          </div>
          <div class="field-group">
            <label for="ost-obj-summary">Summary</label>
            <textarea id="ost-obj-summary" rows="2"${disabledAttr}>${escapeHtml(obj.summary)}</textarea>
          </div>
          <div class="ost-edit-actions">
            <button type="submit" class="btn btn-primary btn-sm"${disabledAttr}>Save Objective</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" id="ost-obj-delete-btn" data-obj-id="${escapeHtml(obj.id)}"${disabledAttr}>Delete</button>
          </div>
        </form>
        <div class="ost-link-section">
          <div class="ost-link-heading">Targets / Key Results</div>
          <ul class="ost-kr-edit-list">
            ${(obj.keyResults || [])
              .map(
                (kr) => `
                <li class="ost-kr-edit-item">
                  <span>${escapeHtml(kr.label)}</span>
                  <button type="button" class="ost-mini-remove" data-ost-remove-kr="${escapeHtml(kr.id)}" data-obj-id="${escapeHtml(obj.id)}" title="Remove target"${disabledAttr}>✕</button>
                </li>`
              )
              .join("")}
          </ul>
          <form id="ost-kr-add-form" class="ost-inline-add" data-obj-id="${escapeHtml(obj.id)}">
            <input id="ost-kr-input" type="text" placeholder="Increase / Reduce X from A to B"${disabledAttr} />
            <button type="submit" class="btn btn-secondary btn-sm"${disabledAttr}>Add</button>
          </form>
        </div>
        <div class="ost-link-section">
          <div class="ost-link-heading">Linked Problems &amp; Opportunities</div>
          <div class="ost-link-checklist">
            ${
              allProblems.length > 0
                ? allProblems
                    .map(
                      (p) => `
                      <label class="ost-check-row">
                        <input type="checkbox" data-ost-toggle-prob="${escapeHtml(p.id)}" data-obj-id="${escapeHtml(obj.id)}"${linkedProbSet.has(p.id) ? " checked" : ""}${disabledAttr} />
                        <span>${escapeHtml(p.title || p.id)}</span>
                      </label>`
                    )
                    .join("")
                : `<p class="muted" style="font-size:12px;margin:0;">No problems or opportunities yet.</p>`
            }
          </div>
        </div>
        <div class="ost-link-section">
          <div class="ost-link-heading">Directly Linked Intents</div>
          <div class="ost-link-checklist">
            ${
              allIntents.length > 0
                ? allIntents
                    .map(
                      (it) => `
                      <label class="ost-check-row">
                        <input type="checkbox" data-ost-toggle-intent="${escapeHtml(it.id)}" data-obj-id="${escapeHtml(obj.id)}"${linkedIntentSet.has(it.id) ? " checked" : ""}${disabledAttr} />
                        <span>${escapeHtml(it.title || it.id)}</span>
                      </label>`
                    )
                    .join("")
                : `<p class="muted" style="font-size:12px;margin:0;">No intents yet.</p>`
            }
          </div>
        </div>
      `;
    }
  }

  return `
    <div class="ost-drawer-backdrop" data-ost-close-drawer></div>
    <aside class="ost-inspector-drawer" role="dialog" aria-label="Item inspector">
      <div class="ost-drawer-header">
        <div class="ost-drawer-title-wrap">
          <span class="ost-kind-badge is-${escapeHtml(type === "idea" ? "solution" : type)}">${escapeHtml(type === "idea" ? "SOLUTION" : type.toUpperCase())}</span>
          <h3 class="ost-drawer-title">${escapeHtml(headerTitle)}</h3>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-ost-close-drawer aria-label="Close inspector">✕</button>
      </div>
      <div class="ost-drawer-body">
        ${editorHtml}
        <div class="ost-drawer-lineage">
          ${renderProvenanceEvidenceHtml(prov, ev, { showViewInTree: false })}
        </div>
      </div>
    </aside>
  `.trim();
}

export function renderObjectives() {
  const root = document.getElementById("objectives-root");
  if (!root) return;

  const query = String(ui.searchQuery || ui.objectivesSearch || "").trim().toLowerCase();
  const index = getLineageIndex();
  const collapsedSet = getCollapsedSet();
  const objectives = store.objectivesState?.objectives || [];
  const allProblems = store.problemsState?.problems || [];
  const allIntents = store.state?.intents || [];

  const filteredObjectives = objectives.filter((obj) => {
    if (!query) return true;
    const probTitles = (obj.linkedProblemIds || []).map((pid) => index.problemsById.get(pid)?.title || "");
    const krLabels = (obj.keyResults || []).map((kr) => kr.label);
    return matchesSearch([obj.title, obj.summary, ...krLabels, ...probTitles], query);
  });

  const assignedProbIds = new Set();
  for (const obj of objectives) {
    for (const pid of obj.linkedProblemIds || []) {
      assignedProbIds.add(pid);
    }
  }
  const unassignedProblems = allProblems.filter(
    (p) => !assignedProbIds.has(p.id) && matchesSearch([p.title, p.summary, p.type], query)
  );

  const solutionLinkedIntentIds = new Set();
  for (const [, intentIds] of index.intentIdsByIdeaId) {
    for (const iid of intentIds) solutionLinkedIntentIds.add(iid);
  }
  const unlinkedIntents = allIntents.filter(
    (it) => !solutionLinkedIntentIds.has(it.id) && matchesSearch([it.title, it.why], query)
  );

  const objectivesHtml =
    filteredObjectives.length > 0
      ? filteredObjectives.map((obj) => renderObjectiveBandHtml(obj, index, collapsedSet)).join("")
      : `<div class="ost-empty-state">
          <p>${objectives.length === 0 ? "No objectives yet. Create your first objective to anchor problems and solutions." : "No objectives match your search."}</p>
        </div>`;

  const unassignedTrayHtml = `
    <section class="ost-tray">
      <button type="button" class="ost-tray-toggle" data-ost-toggle-tray="unassigned" aria-expanded="${unassignedTrayOpen ? "true" : "false"}">
        <span>${unassignedTrayOpen ? "▾" : "▸"} Unassigned to an Objective (${unassignedProblems.length})</span>
      </button>
      ${
        unassignedTrayOpen
          ? `<div class="ost-branches-grid">${
              unassignedProblems.length > 0
                ? unassignedProblems.map((p) => renderProblemBranchHtml(p, index)).join("")
                : `<p class="muted ost-tray-empty">Every problem and opportunity is linked to an objective.</p>`
            }</div>`
          : ""
      }
    </section>
  `.trim();

  const unlinkedIntentsTrayHtml = `
    <section class="ost-tray">
      <button type="button" class="ost-tray-toggle" data-ost-toggle-tray="intents" aria-expanded="${unlinkedIntentsTrayOpen ? "true" : "false"}">
        <span>${unlinkedIntentsTrayOpen ? "▾" : "▸"} Intents not linked from any Solution (${unlinkedIntents.length})</span>
      </button>
      ${
        unlinkedIntentsTrayOpen
          ? `<div class="ost-intents-grid">${
              unlinkedIntents.length > 0
                ? unlinkedIntents
                    .map((it) => {
                      const isHighlighted = highlightTarget?.type === "intent" && highlightTarget?.id === it.id;
                      const isActive = activeInspectorTarget?.type === "intent" && activeInspectorTarget?.id === it.id;
                      return `
                        <button
                          type="button"
                          class="ost-intent-card${isHighlighted ? " is-highlighted" : ""}${isActive ? " is-selected" : ""}"
                          data-ost-inspect-type="intent"
                          data-ost-inspect-id="${escapeHtml(it.id)}"
                          data-ost-node="intent:${escapeHtml(it.id)}"
                        >
                          <div class="ost-card-meta">
                            <span class="ost-kind-badge is-intent">INTENT</span>
                          </div>
                          <div class="ost-card-title">${escapeHtml(it.title || it.id)}</div>
                        </button>
                      `.trim();
                    })
                    .join("")
                : `<p class="muted ost-tray-empty">All intents are linked from a solution.</p>`
            }</div>`
          : ""
      }
    </section>
  `.trim();

  root.innerHTML = `
    <div class="ost-canvas">
      <div class="ost-bands">${objectivesHtml}</div>
      ${unassignedTrayHtml}
      ${unlinkedIntentsTrayHtml}
    </div>
    ${renderInspectorDrawerHtml(index)}
  `;
}

export async function createObjectiveFromPrompt() {
  if (getBootState() !== "READY") return null;
  const title = `New Objective ${(store.objectivesState?.objectives?.length || 0) + 1}`;
  const created = await commandClient.createItem("objectives", {
    title,
    summary: "",
    keyResults: [],
    linkedProblemIds: [],
    linkedIntentIds: [],
    tags: [],
  });
  if (!created || !created.id) return null;
  const normalized = normalizeObjective(created);
  store.objectivesState.objectives.unshift(normalized);
  activeInspectorTarget = { type: "objective", id: normalized.id };
  ui.selectedObjectiveId = normalized.id;
  renderObjectives();
  const titleInput = document.getElementById("ost-obj-title");
  if (titleInput) {
    titleInput.focus();
    titleInput.select?.();
  }
  return normalized;
}

async function patchObjective(objId, changes) {
  if (getBootState() !== "READY") return null;
  const list = store.objectivesState?.objectives || [];
  const idx = list.findIndex((o) => o.id === objId);
  if (idx === -1) return null;
  const current = list[idx];
  const updated = await commandClient.patchItem("objectives", objId, {
    ...changes,
    expectedUpdatedAt: current.updatedAt || "",
  });
  if (updated && updated.id) {
    list[idx] = normalizeObjective(updated);
    objectivesHooks.onObjectivesChanged?.();
  }
  renderObjectives();
  return updated;
}

export function openObjectiveById(id) {
  if (!id) return;
  activeInspectorTarget = { type: "objective", id };
  ui.selectedObjectiveId = id;
  renderObjectives();
}

export function focusInTree(type, id) {
  if (!type || !id) return;
  const index = getLineageIndex();
  const collapsedSet = getCollapsedSet();

  if (type === "objective") {
    collapsedSet.delete(id);
  } else if (type === "problem") {
    const parentObjs = index.objectiveIdsByProblemId.get(id) || [];
    if (parentObjs.length > 0) {
      for (const oid of parentObjs) collapsedSet.delete(oid);
    } else {
      unassignedTrayOpen = true;
    }
  } else if (type === "idea") {
    const idea = index.ideasById.get(id);
    let expandedAny = false;
    for (const pid of idea?.problemIds || []) {
      const parentObjs = index.objectiveIdsByProblemId.get(pid) || [];
      if (parentObjs.length > 0) {
        expandedAny = true;
        for (const oid of parentObjs) collapsedSet.delete(oid);
      }
    }
    if (!expandedAny) unassignedTrayOpen = true;
  } else if (type === "intent") {
    const linkedIdeas = index.ideaIdsByIntentId.get(id) || [];
    if (linkedIdeas.length > 0) {
      for (const iid of linkedIdeas) {
        const idea = index.ideasById.get(iid);
        for (const pid of idea?.problemIds || []) {
          for (const oid of index.objectiveIdsByProblemId.get(pid) || []) {
            collapsedSet.delete(oid);
          }
        }
      }
    } else {
      unlinkedIntentsTrayOpen = true;
    }
  }

  ui.collapsedObjectiveIds = Array.from(collapsedSet);
  highlightTarget = { type, id };
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => {
    highlightTarget = null;
    const prev = document.querySelectorAll(".is-highlighted");
    prev.forEach((el) => el.classList.remove("is-highlighted"));
  }, 2200);

  renderObjectives();
  const el = document.querySelector(`[data-ost-node="${CSS.escape(`${type}:${id}`)}"]`);
  el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

export function bindObjectivesEvents() {
  const root = document.getElementById("objectives-root");
  if (!root) return;

  root.addEventListener("click", (e) => {
    if (
      e.target.closest(".ost-drawer-lineage") &&
      handleLineageTimelineClick(e, {
        openObjectiveById,
        openDiscoveryById: (id) => objectivesHooks.openDiscoveryById?.(id),
        openProblemById: (id) => objectivesHooks.openProblemById?.(id),
        openIdeaById: (id) => objectivesHooks.openIdeaById?.(id),
        openIntentById: (id) => objectivesHooks.openIntentById?.(id),
      })
    ) {
      return;
    }

    const closeBtn = e.target.closest("[data-ost-close-drawer]");
    if (closeBtn) {
      activeInspectorTarget = null;
      renderObjectives();
      return;
    }

    const inspectBtn = e.target.closest("[data-ost-inspect-type][data-ost-inspect-id]");
    if (inspectBtn) {
      activeInspectorTarget = {
        type: inspectBtn.dataset.ostInspectType,
        id: inspectBtn.dataset.ostInspectId,
      };
      if (activeInspectorTarget.type === "objective") {
        ui.selectedObjectiveId = activeInspectorTarget.id;
      }
      renderObjectives();
      return;
    }

    const toggleObj = e.target.closest("[data-ost-toggle-obj]");
    if (toggleObj) {
      toggleCollapsedObjective(toggleObj.dataset.ostToggleObj);
      renderObjectives();
      return;
    }

    const toggleTray = e.target.closest("[data-ost-toggle-tray]");
    if (toggleTray) {
      if (toggleTray.dataset.ostToggleTray === "unassigned") {
        unassignedTrayOpen = !unassignedTrayOpen;
      } else {
        unlinkedIntentsTrayOpen = !unlinkedIntentsTrayOpen;
      }
      renderObjectives();
      return;
    }

    const removeKr = e.target.closest("[data-ost-remove-kr][data-obj-id]");
    if (removeKr) {
      const objId = removeKr.dataset.objId;
      const krId = removeKr.dataset.ostRemoveKr;
      const obj = (store.objectivesState?.objectives || []).find((o) => o.id === objId);
      if (obj) {
        patchObjective(objId, {
          keyResults: obj.keyResults.filter((kr) => kr.id !== krId),
        });
      }
      return;
    }

    const deleteBtn = e.target.closest("#ost-obj-delete-btn");
    if (deleteBtn) {
      const objId = deleteBtn.dataset.objId;
      const obj = (store.objectivesState?.objectives || []).find((o) => o.id === objId);
      if (!obj) return;
      openConfirmDeleteModal({
        title: "Delete Objective",
        message: `Delete "${obj.title}"? Linked problems, opportunities, and intents will stay intact and appear in the unassigned trays if not linked elsewhere.`,
        confirmLabel: "Delete Objective",
        onConfirm: async () => {
          if (getBootState() !== "READY") return;
          await commandClient.deleteItem("objectives", objId);
          store.objectivesState.objectives = (store.objectivesState?.objectives || []).filter(
            (o) => o.id !== objId
          );
          if (activeInspectorTarget?.type === "objective" && activeInspectorTarget?.id === objId) {
            activeInspectorTarget = null;
          }
          if (ui.selectedObjectiveId === objId) ui.selectedObjectiveId = null;
          objectivesHooks.onObjectivesChanged?.();
          renderObjectives();
        },
      });
    }
  });

  root.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const header = e.target.closest?.(".ost-objective-header[data-ost-toggle-obj]");
    if (!header || e.target !== header) return;
    e.preventDefault();
    toggleCollapsedObjective(header.dataset.ostToggleObj);
    renderObjectives();
  });

  root.addEventListener("change", (e) => {
    const probCheck = e.target.closest("[data-ost-toggle-prob][data-obj-id]");
    if (probCheck) {
      const objId = probCheck.dataset.objId;
      const probId = probCheck.dataset.ostToggleProb;
      const obj = (store.objectivesState?.objectives || []).find((o) => o.id === objId);
      if (!obj) return;
      const next = new Set(obj.linkedProblemIds || []);
      if (probCheck.checked) next.add(probId);
      else next.delete(probId);
      patchObjective(objId, { linkedProblemIds: Array.from(next) });
      return;
    }

    const intentCheck = e.target.closest("[data-ost-toggle-intent][data-obj-id]");
    if (intentCheck) {
      const objId = intentCheck.dataset.objId;
      const intentId = intentCheck.dataset.ostToggleIntent;
      const obj = (store.objectivesState?.objectives || []).find((o) => o.id === objId);
      if (!obj) return;
      const next = new Set(obj.linkedIntentIds || []);
      if (intentCheck.checked) next.add(intentId);
      else next.delete(intentId);
      patchObjective(objId, { linkedIntentIds: Array.from(next) });
    }
  });

  root.addEventListener("submit", (e) => {
    const editForm = e.target.closest("#ost-obj-edit-form");
    if (editForm) {
      e.preventDefault();
      const objId = editForm.dataset.objId;
      const titleEl = document.getElementById("ost-obj-title");
      const summaryEl = document.getElementById("ost-obj-summary");
      const title = String(titleEl?.value || "").trim();
      if (!title) return;
      patchObjective(objId, {
        title,
        summary: String(summaryEl?.value || "").trim(),
      });
      return;
    }

    const krForm = e.target.closest("#ost-kr-add-form");
    if (krForm) {
      e.preventDefault();
      const objId = krForm.dataset.objId;
      const input = document.getElementById("ost-kr-input");
      const label = String(input?.value || "").trim();
      if (!label) return;
      const obj = (store.objectivesState?.objectives || []).find((o) => o.id === objId);
      if (!obj) return;
      const nextKr = { id: `kr-${Date.now().toString(36)}`, label, status: "" };
      patchObjective(objId, { keyResults: [...obj.keyResults, nextKr] });
    }
  });
}
