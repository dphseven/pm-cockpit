/**
 * @fileoverview Solutioning Variant 1: 4-Column Flow Board with live SVG Bezier lineage connectors.
 */

import { computeLineageSubgraph } from "../../core/solutioningGraph.js";
import { stripHtml } from "../../core/richText.js";
import { escapeHtml } from "../../core/utils.js";

const STAGES = [
  { key: "discovery", label: "Discovery", icon: "✦", empty: "No discovery entries match." },
  { key: "problem", label: "Problems & Opportunities", icon: "❖", empty: "No problems or opportunities match." },
  { key: "idea", label: "Ideas", icon: "✧", empty: "No ideas match." },
  { key: "intent", label: "Intents", icon: "◎", empty: "No intents match." },
];

function summarize(text, maxLen = 96) {
  const clean = stripHtml(String(text || "")).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function renderCardHtml(node, selectedKey, subgraph) {
  const isSelected = selectedKey === node.key;
  const hasSelection = Boolean(selectedKey);
  const isConnected = hasSelection && subgraph.connectedNodeKeys.has(node.key);
  const isDimmed = hasSelection && !isConnected;
  const summary = summarize(node.summary);

  const metaParts = [];
  if (node.subType) metaParts.push(`<span class="sol-chip sol-chip-subtle">${escapeHtml(node.subType)}</span>`);
  if (node.status) metaParts.push(`<span class="sol-chip sol-chip-status">${escapeHtml(node.status)}</span>`);
  if (node.persona) metaParts.push(`<span class="sol-chip sol-chip-persona">@${escapeHtml(node.persona)}</span>`);

  const tagsHtml = node.tags
    .slice(0, 3)
    .map((tag) => `<span class="sol-tag">#${escapeHtml(tag)}</span>`)
    .join("");

  const classes = [
    "sol-node-card",
    `is-${node.type}`,
    isSelected ? "is-selected" : "",
    isConnected && !isSelected ? "is-connected" : "",
    isDimmed ? "is-dimmed" : "",
    node.isOrphan ? "is-orphan" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <article
      class="${classes}"
      data-sol-node-key="${escapeHtml(node.key)}"
      tabindex="0"
      role="button"
      aria-pressed="${isSelected ? "true" : "false"}"
    >
      <div class="sol-node-meta">${metaParts.join("")}</div>
      <h4 class="sol-node-title">${escapeHtml(node.title)}</h4>
      ${summary ? `<p class="sol-node-summary">${escapeHtml(summary)}</p>` : ""}
      ${tagsHtml ? `<div class="sol-node-tags">${tagsHtml}</div>` : ""}
      <div class="sol-node-footer">
        <span class="sol-link-stat" title="Upstream / Downstream links">← ${node.inEdgeKeys.length} · ${node.outEdgeKeys.length} →</span>
        ${node.isOrphan ? `<span class="sol-orphan-pill">Unlinked</span>` : ""}
      </div>
    </article>
  `.trim();
}

function drawConnectorPaths(boardEl, svgEl, graph, activeSubgraph, activeKey) {
  const boardRect = boardEl.getBoundingClientRect();
  if (boardRect.width === 0 || boardRect.height === 0) return;

  svgEl.setAttribute("viewBox", `0 0 ${boardRect.width} ${boardRect.height}`);
  svgEl.setAttribute("width", String(boardRect.width));
  svgEl.setAttribute("height", String(boardRect.height));

  const cardEls = new Map();
  boardEl.querySelectorAll("[data-sol-node-key]").forEach((el) => {
    const key = el.getAttribute("data-sol-node-key");
    if (key) cardEls.set(key, el);
  });

  const hasActive = Boolean(activeKey);
  const paths = [];

  for (const edge of graph.edges) {
    const isHighlighted = hasActive && activeSubgraph.connectedEdgeKeys.has(edge.key);
    if (edge.kind === "problem-intent" && edge.viaIdea && !isHighlighted) {
      continue;
    }
    const fromEl = cardEls.get(edge.fromKey);
    const toEl = cardEls.get(edge.toKey);
    if (!fromEl || !toEl) continue;

    const r1 = fromEl.getBoundingClientRect();
    const r2 = toEl.getBoundingClientRect();
    const x1 = r1.right - boardRect.left;
    const y1 = r1.top + r1.height / 2 - boardRect.top;
    const x2 = r2.left - boardRect.left;
    const y2 = r2.top + r2.height / 2 - boardRect.top;
    const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    const classes = [
      "sol-edge-path",
      `is-${edge.kind}`,
      edge.relation === "contradicts" ? "is-contradicts" : "",
      edge.kind === "problem-intent" && !edge.viaIdea ? "is-direct" : "",
      isHighlighted ? "is-highlighted" : "",
      hasActive && !isHighlighted ? "is-dimmed" : "",
    ]
      .filter(Boolean)
      .join(" ");

    paths.push(`<path class="${classes}" d="${d}" data-edge-key="${escapeHtml(edge.key)}" />`);
  }

  svgEl.innerHTML = paths.join("");
}

export function renderFlowBoard({ host, graph, subgraph, selectedKey, callbacks }) {
  host._solFlowCleanup?.();
  host._solFlowCleanup = null;

  const colsHtml = STAGES.map((stage) => {
    const nodes = graph.byStage[stage.key] || [];
    const cardsHtml =
      nodes.length > 0
        ? nodes.map((n) => renderCardHtml(n, selectedKey, subgraph)).join("")
        : `<p class="muted sol-col-empty">${escapeHtml(stage.empty)}</p>`;
    return `
      <div class="sol-flow-col is-${stage.key}">
        <div class="sol-flow-col-header">
          <span class="sol-flow-col-title">
            <span aria-hidden="true">${stage.icon}</span>
            ${escapeHtml(stage.label)}
          </span>
          <span class="tag">${nodes.length}</span>
        </div>
        <div class="sol-flow-col-body">${cardsHtml}</div>
      </div>
    `.trim();
  }).join("");

  host.innerHTML = `
    <div class="sol-flow-board" id="sol-flow-board">
      <svg class="sol-flow-svg" id="sol-flow-svg" aria-hidden="true"></svg>
      <div class="sol-flow-columns">${colsHtml}</div>
    </div>
  `.trim();

  const boardEl = host.querySelector("#sol-flow-board");
  const svgEl = host.querySelector("#sol-flow-svg");
  if (!boardEl || !svgEl) return;

  let hoveredKey = null;
  let rafId = 0;

  const syncVisuals = () => {
    const activeKey = hoveredKey || selectedKey || null;
    const activeSub = activeKey ? computeLineageSubgraph(graph, activeKey) : subgraph;
    const hasActive = Boolean(activeKey);

    boardEl.querySelectorAll("[data-sol-node-key]").forEach((el) => {
      const key = el.getAttribute("data-sol-node-key");
      const isSelected = selectedKey === key;
      const isHovered = hoveredKey === key;
      const isConnected = hasActive && activeSub.connectedNodeKeys.has(key);
      el.classList.toggle("is-selected", isSelected);
      el.classList.toggle("is-hovered", isHovered);
      el.classList.toggle("is-connected", isConnected && !isSelected);
      el.classList.toggle("is-dimmed", hasActive && !isConnected);
    });

    drawConnectorPaths(boardEl, svgEl, graph, activeSub, activeKey);
  };

  const scheduleDraw = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      syncVisuals();
    });
  };

  scheduleDraw();

  const onBoardClick = (e) => {
    const card = e.target.closest("[data-sol-node-key]");
    if (!card) return;
    const key = card.getAttribute("data-sol-node-key");
    if (key) callbacks.onSelectNode(key);
  };

  const onBoardKeydown = (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest("[data-sol-node-key]");
    if (!card) return;
    e.preventDefault();
    const key = card.getAttribute("data-sol-node-key");
    if (key) callbacks.onSelectNode(key);
  };

  const onMouseOver = (e) => {
    const card = e.target.closest("[data-sol-node-key]");
    const nextHover = card ? card.getAttribute("data-sol-node-key") : null;
    if (nextHover !== hoveredKey) {
      hoveredKey = nextHover;
      syncVisuals();
    }
  };

  const onMouseLeave = () => {
    if (hoveredKey !== null) {
      hoveredKey = null;
      syncVisuals();
    }
  };

  boardEl.addEventListener("click", onBoardClick);
  boardEl.addEventListener("keydown", onBoardKeydown);
  boardEl.addEventListener("mouseover", onMouseOver);
  boardEl.addEventListener("mouseleave", onMouseLeave);

  const colBodies = Array.from(boardEl.querySelectorAll(".sol-flow-col-body"));
  colBodies.forEach((col) => col.addEventListener("scroll", scheduleDraw, { passive: true }));

  let resizeObserver = null;
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(scheduleDraw);
    resizeObserver.observe(boardEl);
  }
  window.addEventListener("resize", scheduleDraw);

  host._solFlowCleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    boardEl.removeEventListener("click", onBoardClick);
    boardEl.removeEventListener("keydown", onBoardKeydown);
    boardEl.removeEventListener("mouseover", onMouseOver);
    boardEl.removeEventListener("mouseleave", onMouseLeave);
    colBodies.forEach((col) => col.removeEventListener("scroll", scheduleDraw));
    resizeObserver?.disconnect();
    window.removeEventListener("resize", scheduleDraw);
  };
}
