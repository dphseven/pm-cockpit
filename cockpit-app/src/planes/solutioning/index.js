/**
 * @fileoverview Solutioning Visualization Plane (`Discovery -> Problems/Opps -> Ideas -> Intents`):
 * Hosts a 4-variant UI carousel (`◀ [Variant X/4] ▶`), shared lineage highlighting,
 * interactive linking/unlinking via `commandClient`, and a cross-plane side Inspector.
 *
 * Guidelines & Agent Considerations:
 * - Never import from `ui/`, `integrations/`, or other `planes/`.
 * - All API I/O must go through commandClient; never access banned domain localStorage keys.
 * - Always escape dynamic HTML with `escapeHtml()`.
 */

import { commandClient } from "../../core/commandClient.js";
import {
  buildSolutioningGraph,
  computeLineageSubgraph,
  filterSolutioningGraph,
  makeNodeKey,
  parseNodeKey,
} from "../../core/solutioningGraph.js";
import { stripHtml } from "../../core/richText.js";
import { store, ui } from "../../core/state.js";
import { escapeHtml } from "../../core/utils.js";
import { renderFlowBoard } from "./variantFlowBoard.js";
import { renderOstTree } from "./variantOstTree.js";
import { renderNodeCanvas } from "./variantNodeCanvas.js";
import { renderFunnelMatrix } from "./variantFunnelMatrix.js";

const VARIANT_STORAGE_KEY = "pm_cockpit_solutioning_variant";

export const SOLUTIONING_VARIANTS = [
  {
    id: "flow-board",
    name: "Flow Board",
    desc: "4-column lineage map with live Bezier connectors",
    render: renderFlowBoard,
  },
  {
    id: "ost-tree",
    name: "Opportunity Solution Tree",
    desc: "Hierarchical tree from Discovery & Opportunities to Ideas & Intents",
    render: renderOstTree,
  },
  {
    id: "node-canvas",
    name: "Freeform Node Canvas",
    desc: "Pan, zoom, drag cards, and wire links spatially",
    render: renderNodeCanvas,
  },
  {
    id: "funnel-matrix",
    name: "Funnel & Evidence Matrix",
    desc: "Discovery-to-Intent coverage, conversion funnel, and gap radar",
    render: renderFunnelMatrix,
  },
];

let solutioningHooks = {};

export function registerSolutioningHooks(hooks) {
  solutioningHooks = hooks || {};
}

function loadSavedVariantIndex() {
  try {
    const raw = Number(localStorage.getItem(VARIANT_STORAGE_KEY));
    if (Number.isInteger(raw) && raw >= 0 && raw < SOLUTIONING_VARIANTS.length) {
      ui.solutioningVariantIndex = raw;
    }
  } catch {
    // Ignore storage errors
  }
}

function saveVariantIndex(idx) {
  try {
    localStorage.setItem(VARIANT_STORAGE_KEY, String(idx));
  } catch {
    // Ignore storage errors
  }
}

export function setSolutioningVariant(index) {
  const len = SOLUTIONING_VARIANTS.length;
  const normalized = ((Number(index) % len) + len) % len;
  ui.solutioningVariantIndex = normalized;
  saveVariantIndex(normalized);
  renderSolutioning();
}

export function cycleSolutioningVariant(delta) {
  setSolutioningVariant((ui.solutioningVariantIndex || 0) + delta);
}

function getCollectionsSnapshot() {
  return {
    discoveryEntries: store.discoveryState?.entries || [],
    problems: store.problemsState?.problems || [],
    ideas: store.ideasState?.ideas || [],
    intents: store.state?.intents || [],
  };
}

function selectNode(key) {
  ui.solutioningSelectedKey = ui.solutioningSelectedKey === key ? null : key;
  renderSolutioning();
}

function openNativePlane(type, id) {
  if (!id) return;
  if (type === "discovery") solutioningHooks.openDiscoveryById?.(id);
  else if (type === "problem") solutioningHooks.openProblemById?.(id);
  else if (type === "idea") solutioningHooks.openIdeaById?.(id);
  else if (type === "intent") solutioningHooks.openIntentById?.(id);
}

async function patchWithRollback(routeKind, item, patchFields) {
  if (!item || !item.id) return false;
  const snapshot = structuredClone(item);
  const expectedUpdatedAt = typeof item.updatedAt === "string" ? item.updatedAt : "";
  Object.assign(item, patchFields);
  try {
    const updated = await commandClient.patchItem(routeKind, item.id, {
      ...patchFields,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      item.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    Object.assign(item, snapshot);
    return false;
  }
}

function orderedPair(keyA, keyB) {
  const a = parseNodeKey(keyA);
  const b = parseNodeKey(keyB);
  if (!a || !b) return null;
  const rank = { discovery: 0, problem: 1, idea: 2, intent: 3 };
  return rank[a.type] <= rank[b.type] ? [a, b] : [b, a];
}

async function linkNodes(keyA, keyB) {
  const pair = orderedPair(keyA, keyB);
  if (!pair) return;
  const [from, to] = pair;

  if (from.type === "discovery" && to.type === "problem") {
    const prob = (store.problemsState?.problems || []).find((p) => p && p.id === to.id);
    if (!prob) return;
    const existing = Array.isArray(prob.linkedDiscovery) ? prob.linkedDiscovery : [];
    if (existing.some((l) => l && l.discoveryId === from.id)) return;
    const nextLinked = [...existing, { discoveryId: from.id, relation: "supports", note: "" }];
    await patchWithRollback("problems", prob, { linkedDiscovery: nextLinked });
  } else if (from.type === "problem" && to.type === "idea") {
    const idea = (store.ideasState?.ideas || []).find((i) => i && i.id === to.id);
    if (!idea) return;
    const existing = Array.isArray(idea.problemIds) ? idea.problemIds : [];
    if (existing.includes(from.id)) return;
    await patchWithRollback("ideas", idea, { problemIds: [...existing, from.id] });
  } else if (from.type === "idea" && to.type === "intent") {
    const idea = (store.ideasState?.ideas || []).find((i) => i && i.id === from.id);
    const intent = (store.state?.intents || []).find((it) => it && it.id === to.id);
    if (intent && intent.sourceIdeaId !== from.id) {
      await patchWithRollback("intent.items", intent, { sourceIdeaId: from.id });
    }
    if (idea && idea.promotedIntentId !== to.id) {
      await patchWithRollback("ideas", idea, { promotedIntentId: to.id });
    }
  } else if (from.type === "problem" && to.type === "intent") {
    const prob = (store.problemsState?.problems || []).find((p) => p && p.id === from.id);
    const intent = (store.state?.intents || []).find((it) => it && it.id === to.id);
    if (intent) {
      const pids = Array.isArray(intent.problemIds) ? intent.problemIds : [];
      if (!pids.includes(from.id)) {
        await patchWithRollback("intent.items", intent, { problemIds: [...pids, from.id] });
      }
    }
    if (prob) {
      const iids = Array.isArray(prob.linkedIntentIds) ? prob.linkedIntentIds : [];
      if (!iids.includes(to.id)) {
        await patchWithRollback("problems", prob, { linkedIntentIds: [...iids, to.id] });
      }
    }
  }

  solutioningHooks.onDataChanged?.();
  renderSolutioning();
}

async function unlinkNodes(keyA, keyB) {
  const pair = orderedPair(keyA, keyB);
  if (!pair) return;
  const [from, to] = pair;

  if (from.type === "discovery" && to.type === "problem") {
    const prob = (store.problemsState?.problems || []).find((p) => p && p.id === to.id);
    if (prob && Array.isArray(prob.linkedDiscovery)) {
      const next = prob.linkedDiscovery.filter((l) => l && l.discoveryId !== from.id);
      if (next.length !== prob.linkedDiscovery.length) {
        await patchWithRollback("problems", prob, { linkedDiscovery: next });
      }
    }
    const disc = (store.discoveryState?.entries || []).find((d) => d && d.id === from.id);
    if (disc && Array.isArray(disc.linkedProblems) && disc.linkedProblems.includes(to.id)) {
      await patchWithRollback("discovery.entries", disc, {
        linkedProblems: disc.linkedProblems.filter((id) => id !== to.id),
      });
    }
  } else if (from.type === "problem" && to.type === "idea") {
    const idea = (store.ideasState?.ideas || []).find((i) => i && i.id === to.id);
    if (idea && Array.isArray(idea.problemIds)) {
      await patchWithRollback("ideas", idea, {
        problemIds: idea.problemIds.filter((id) => id !== from.id),
      });
    }
  } else if (from.type === "idea" && to.type === "intent") {
    const idea = (store.ideasState?.ideas || []).find((i) => i && i.id === from.id);
    const intent = (store.state?.intents || []).find((it) => it && it.id === to.id);
    if (intent && intent.sourceIdeaId === from.id) {
      await patchWithRollback("intent.items", intent, { sourceIdeaId: "" });
    }
    if (idea && idea.promotedIntentId === to.id) {
      await patchWithRollback("ideas", idea, { promotedIntentId: "" });
    }
  } else if (from.type === "problem" && to.type === "intent") {
    const prob = (store.problemsState?.problems || []).find((p) => p && p.id === from.id);
    const intent = (store.state?.intents || []).find((it) => it && it.id === to.id);
    if (intent && Array.isArray(intent.problemIds) && intent.problemIds.includes(from.id)) {
      await patchWithRollback("intent.items", intent, {
        problemIds: intent.problemIds.filter((id) => id !== from.id),
      });
    }
    if (prob && Array.isArray(prob.linkedIntentIds) && prob.linkedIntentIds.includes(to.id)) {
      await patchWithRollback("problems", prob, {
        linkedIntentIds: prob.linkedIntentIds.filter((id) => id !== to.id),
      });
    }
  }

  solutioningHooks.onDataChanged?.();
  renderSolutioning();
}

async function toggleDiscoveryRelation(discId, probId) {
  const prob = (store.problemsState?.problems || []).find((p) => p && p.id === probId);
  if (!prob) return;
  const list = Array.isArray(prob.linkedDiscovery) ? [...prob.linkedDiscovery] : [];
  const idx = list.findIndex((l) => l && l.discoveryId === discId);
  if (idx >= 0) {
    const currentRel = list[idx].relation === "contradicts" ? "contradicts" : "supports";
    list[idx] = { ...list[idx], relation: currentRel === "contradicts" ? "supports" : "contradicts" };
  } else {
    list.push({ discoveryId: discId, relation: "contradicts", note: "" });
  }
  await patchWithRollback("problems", prob, { linkedDiscovery: list });
  solutioningHooks.onDataChanged?.();
  renderSolutioning();
}

function getLinkableTargets(node, fullGraph) {
  const alreadyLinked = new Set([node.key]);
  for (const ek of node.inEdgeKeys) {
    const edge = fullGraph.edgeByKey.get(ek);
    if (edge) alreadyLinked.add(edge.fromKey);
  }
  for (const ek of node.outEdgeKeys) {
    const edge = fullGraph.edgeByKey.get(ek);
    if (edge) alreadyLinked.add(edge.toKey);
  }

  const targetStagesByType = {
    discovery: ["problem"],
    problem: ["discovery", "idea", "intent"],
    idea: ["problem", "intent"],
    intent: ["idea", "problem"],
  };

  const allowedTypes = targetStagesByType[node.type] || [];
  const options = [];
  for (const targetType of allowedTypes) {
    for (const candidate of fullGraph.byStage[targetType] || []) {
      if (!alreadyLinked.has(candidate.key)) {
        options.push(candidate);
      }
    }
  }
  return options;
}

function renderInspector(fullGraph) {
  const inspectorEl = document.getElementById("sol-inspector");
  if (!inspectorEl) return;

  const selectedKey = ui.solutioningSelectedKey;
  const node = selectedKey ? fullGraph.nodes.get(selectedKey) : null;
  if (!node) {
    inspectorEl.classList.add("hidden");
    inspectorEl.innerHTML = "";
    return;
  }

  inspectorEl.classList.remove("hidden");

  const stageNames = {
    discovery: "Discovery",
    problem: node.subType || "Problem",
    idea: "Idea",
    intent: "Intent",
  };
  const planeNames = {
    discovery: "Discovery",
    problem: "Problems & Opps",
    idea: "Ideas",
    intent: "Intent",
  };

  const upstreamEdges = node.inEdgeKeys.map((ek) => fullGraph.edgeByKey.get(ek)).filter(Boolean);
  const downstreamEdges = node.outEdgeKeys.map((ek) => fullGraph.edgeByKey.get(ek)).filter(Boolean);

  const renderLinkRow = (edge, peerKey) => {
    const peer = fullGraph.nodes.get(peerKey);
    if (!peer) return "";
    const isDiscProb = edge.kind === "discovery-problem";
    const relBtn = isDiscProb
      ? `<button
          type="button"
          class="sol-rel-toggle ${edge.relation === "contradicts" ? "is-contradicts" : "is-supports"}"
          data-sol-toggle-rel="${escapeHtml(edge.fromKey)}|${escapeHtml(edge.toKey)}"
          title="Toggle Supports / Contradicts"
        >${edge.relation === "contradicts" ? "▼ Contradicts" : "▲ Supports"}</button>`
      : "";
    return `
      <div class="sol-insp-link-row">
        <button type="button" class="sol-insp-link-btn" data-sol-jump-node="${escapeHtml(peer.key)}">
          <span class="sol-stage-pill is-${escapeHtml(peer.type)}">${escapeHtml(peer.subType || peer.type)}</span>
          <span class="sol-insp-link-title">${escapeHtml(peer.title)}</span>
        </button>
        <div class="sol-insp-link-actions">
          ${relBtn}
          <button
            type="button"
            class="btn btn-xs btn-ghost"
            data-sol-unlink="${escapeHtml(node.key)}|${escapeHtml(peer.key)}"
            title="Remove link"
            aria-label="Unlink ${escapeHtml(peer.title)}"
          >✕</button>
        </div>
      </div>
    `.trim();
  };

  const linkable = getLinkableTargets(node, fullGraph);
  const linkOptionsHtml = linkable
    .map(
      (cand) =>
        `<option value="${escapeHtml(cand.key)}">[${escapeHtml(cand.subType || cand.type)}] ${escapeHtml(cand.title)}</option>`
    )
    .join("");

  const cleanSummary = stripHtml(node.summary || "").trim();
  const canPromoteIdea = node.type === "idea" && !node.raw?.promotedIntentId;

  inspectorEl.innerHTML = `
    <div class="sol-insp-header">
      <div class="sol-insp-badges">
        <span class="sol-stage-pill is-${escapeHtml(node.type)}">${escapeHtml(stageNames[node.type])}</span>
        ${node.status ? `<span class="sol-chip sol-chip-status">${escapeHtml(node.status)}</span>` : ""}
        ${node.persona ? `<span class="sol-chip sol-chip-persona">@${escapeHtml(node.persona)}</span>` : ""}
      </div>
      <button type="button" class="btn btn-xs btn-ghost" id="sol-inspector-close" aria-label="Close inspector">✕</button>
    </div>

    <h3 class="sol-insp-title">${escapeHtml(node.title)}</h3>
    ${cleanSummary ? `<p class="sol-insp-summary">${escapeHtml(cleanSummary)}</p>` : `<p class="muted sol-insp-summary">No description recorded.</p>`}

    <div class="sol-insp-primary-actions">
      <button type="button" class="btn btn-xs btn-secondary" id="sol-open-native">Open in ${escapeHtml(planeNames[node.type])} ↗</button>
      ${canPromoteIdea ? `<button type="button" class="btn btn-xs btn-primary" id="sol-promote-idea">Promote to Intent →</button>` : ""}
    </div>

    <div class="sol-insp-section">
      <div class="sol-insp-section-head">
        <span>Upstream Links</span>
        <span class="tag">${upstreamEdges.length}</span>
      </div>
      <div class="sol-insp-link-list">
        ${upstreamEdges.length > 0 ? upstreamEdges.map((e) => renderLinkRow(e, e.fromKey)).join("") : `<p class="muted sol-insp-empty">No upstream links.</p>`}
      </div>
    </div>

    <div class="sol-insp-section">
      <div class="sol-insp-section-head">
        <span>Downstream Links</span>
        <span class="tag">${downstreamEdges.length}</span>
      </div>
      <div class="sol-insp-link-list">
        ${downstreamEdges.length > 0 ? downstreamEdges.map((e) => renderLinkRow(e, e.toKey)).join("") : `<p class="muted sol-insp-empty">No downstream links.</p>`}
      </div>
    </div>

    <div class="sol-insp-section">
      <div class="sol-insp-section-head">
        <span>+ Wire New Link</span>
      </div>
      ${
        linkable.length > 0
          ? `
            <div class="sol-insp-add-link">
              <select id="sol-insp-link-select" class="sol-insp-select" aria-label="Select item to link">
                <option value="">Choose item to link…</option>
                ${linkOptionsHtml}
              </select>
              <button type="button" class="btn btn-xs btn-primary" id="sol-insp-link-btn">Link</button>
            </div>
          `.trim()
          : `<p class="muted sol-insp-empty">All eligible items are already linked.</p>`
      }
    </div>
  `.trim();
}

export function renderSolutioning() {
  const host = document.getElementById("sol-stage-host");
  if (!host) return;

  const fullGraph = buildSolutioningGraph(getCollectionsSnapshot());
  if (ui.solutioningSelectedKey && !fullGraph.nodes.has(ui.solutioningSelectedKey)) {
    ui.solutioningSelectedKey = null;
  }

  const filteredGraph = filterSolutioningGraph(
    fullGraph,
    ui.searchQuery || "",
    ui.solutioningFilterMode || "all"
  );
  const subgraph = computeLineageSubgraph(filteredGraph, ui.solutioningSelectedKey);

  const idx = Math.max(0, Math.min(SOLUTIONING_VARIANTS.length - 1, Number(ui.solutioningVariantIndex) || 0));
  const variant = SOLUTIONING_VARIANTS[idx];

  const counterEl = document.getElementById("sol-variant-counter");
  const nameEl = document.getElementById("sol-variant-name");
  const descEl = document.getElementById("sol-variant-desc");
  const countsEl = document.getElementById("sol-stage-counts");
  const clearBtn = document.getElementById("sol-clear-selection");

  if (counterEl) counterEl.textContent = `Variant ${idx + 1}/${SOLUTIONING_VARIANTS.length}`;
  if (nameEl) nameEl.textContent = variant.name;
  if (descEl) descEl.textContent = variant.desc;
  if (countsEl) {
    countsEl.textContent = `${filteredGraph.byStage.discovery.length} Disc · ${filteredGraph.byStage.problem.length} Opps · ${filteredGraph.byStage.idea.length} Ideas · ${filteredGraph.byStage.intent.length} Intents`;
  }
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", !ui.solutioningSelectedKey);
  }

  document.querySelectorAll("[data-sol-variant]").forEach((dot) => {
    const dotIdx = Number(dot.getAttribute("data-sol-variant"));
    const isActive = dotIdx === idx;
    dot.classList.toggle("active", isActive);
    dot.setAttribute("aria-pressed", isActive ? "true" : "false");
  });

  document.querySelectorAll("#sol-filter-mode [data-sol-filter]").forEach((btn) => {
    const isActive = btn.getAttribute("data-sol-filter") === (ui.solutioningFilterMode || "all");
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });

  variant.render({
    host,
    graph: filteredGraph,
    fullGraph,
    subgraph,
    selectedKey: ui.solutioningSelectedKey,
    callbacks: {
      onSelectNode: selectNode,
      onLinkNodes: linkNodes,
    },
  });

  renderInspector(fullGraph);
}

export function bindSolutioningEvents() {
  loadSavedVariantIndex();

  document.getElementById("sol-prev-variant")?.addEventListener("click", () => {
    cycleSolutioningVariant(-1);
  });

  document.getElementById("sol-next-variant")?.addEventListener("click", () => {
    cycleSolutioningVariant(1);
  });

  document.querySelectorAll("[data-sol-variant]").forEach((dot) => {
    dot.addEventListener("click", () => {
      setSolutioningVariant(Number(dot.getAttribute("data-sol-variant")));
    });
  });

  document.getElementById("sol-filter-mode")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sol-filter]");
    if (!btn) return;
    const nextMode = btn.getAttribute("data-sol-filter");
    if (nextMode === "all" || nextMode === "connected" || nextMode === "gaps") {
      ui.solutioningFilterMode = nextMode;
      renderSolutioning();
    }
  });

  document.getElementById("sol-clear-selection")?.addEventListener("click", () => {
    ui.solutioningSelectedKey = null;
    renderSolutioning();
  });

  const inspectorEl = document.getElementById("sol-inspector");
  inspectorEl?.addEventListener("click", async (e) => {
    if (e.target.closest("#sol-inspector-close")) {
      ui.solutioningSelectedKey = null;
      renderSolutioning();
      return;
    }

    if (e.target.closest("#sol-open-native")) {
      const parsed = parseNodeKey(ui.solutioningSelectedKey || "");
      if (parsed) openNativePlane(parsed.type, parsed.id);
      return;
    }

    if (e.target.closest("#sol-promote-idea")) {
      const parsed = parseNodeKey(ui.solutioningSelectedKey || "");
      if (parsed && parsed.type === "idea") {
        const result = await solutioningHooks.promoteIdeaToIntent?.(parsed.id);
        const promotedId = result?.intent?.id;
        if (promotedId) {
          ui.solutioningSelectedKey = makeNodeKey("intent", promotedId);
        }
        solutioningHooks.onDataChanged?.();
        renderSolutioning();
      }
      return;
    }

    const jumpBtn = e.target.closest("[data-sol-jump-node]");
    if (jumpBtn) {
      const targetKey = jumpBtn.getAttribute("data-sol-jump-node");
      if (targetKey) {
        ui.solutioningSelectedKey = targetKey;
        renderSolutioning();
      }
      return;
    }

    const unlinkBtn = e.target.closest("[data-sol-unlink]");
    if (unlinkBtn) {
      const raw = unlinkBtn.getAttribute("data-sol-unlink") || "";
      const [keyA, keyB] = raw.split("|");
      if (keyA && keyB) await unlinkNodes(keyA, keyB);
      return;
    }

    const toggleRelBtn = e.target.closest("[data-sol-toggle-rel]");
    if (toggleRelBtn) {
      const raw = toggleRelBtn.getAttribute("data-sol-toggle-rel") || "";
      const [discKey, probKey] = raw.split("|");
      const disc = parseNodeKey(discKey || "");
      const prob = parseNodeKey(probKey || "");
      if (disc && prob) await toggleDiscoveryRelation(disc.id, prob.id);
      return;
    }

    if (e.target.closest("#sol-insp-link-btn")) {
      const selectEl = document.getElementById("sol-insp-link-select");
      const targetKey = selectEl?.value || "";
      if (ui.solutioningSelectedKey && targetKey) {
        await linkNodes(ui.solutioningSelectedKey, targetKey);
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (ui.activeView !== "solutioning") return;
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        active.isContentEditable)
    ) {
      return;
    }
    e.preventDefault();
    cycleSolutioningVariant(e.key === "ArrowRight" ? 1 : -1);
  });
}
