/**
 * @fileoverview Solutioning Variant 3: Freeform 2D Node Canvas with pan, zoom, draggable cards, and port-to-card wiring.
 */

import { computeInitialCanvasLayout, parseNodeKey } from "../../core/solutioningGraph.js";
import { stripHtml } from "../../core/richText.js";
import { escapeHtml } from "../../core/utils.js";

const CARD_WIDTH = 240;
const MIN_ZOOM = 0.45;
const MAX_ZOOM = 1.8;

const canvasState = {
  /** @type {Map<string, { x: number, y: number }>} */
  positions: new Map(),
  panX: 0,
  panY: 0,
  zoom: 1,
  initialized: false,
};

function isValidLinkPair(fromKey, toKey) {
  const a = parseNodeKey(fromKey);
  const b = parseNodeKey(toKey);
  if (!a || !b) return false;
  return (
    (a.type === "discovery" && b.type === "problem") ||
    (a.type === "problem" && b.type === "idea") ||
    (a.type === "idea" && b.type === "intent") ||
    (a.type === "problem" && b.type === "intent")
  );
}

function summarize(text, maxLen = 72) {
  const clean = stripHtml(String(text || "")).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function buildEdgePath(fromPos, toPos, fromH = 92, toH = 92) {
  const x1 = fromPos.x + CARD_WIDTH;
  const y1 = fromPos.y + fromH / 2;
  const x2 = toPos.x;
  const y2 = toPos.y + toH / 2;
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function syncPositions(graph, forceReset = false) {
  const initial = computeInitialCanvasLayout(graph);
  if (forceReset || !canvasState.initialized) {
    canvasState.positions = initial;
    canvasState.initialized = true;
    return;
  }
  for (const [key, pos] of initial.entries()) {
    if (!canvasState.positions.has(key)) {
      canvasState.positions.set(key, pos);
    }
  }
}

export function renderNodeCanvas({ host, graph, subgraph, selectedKey, callbacks }) {
  host._solCanvasCleanup?.();
  host._solCanvasCleanup = null;

  syncPositions(graph, false);

  const stageGuides = [
    { label: "✦ Discovery", x: 48 },
    { label: "❖ Problems & Opps", x: 368 },
    { label: "✧ Ideas", x: 688 },
    { label: "◎ Intents", x: 1008 },
  ];

  const guidesHtml = stageGuides
    .map((g) => `<div class="sol-canvas-guide" style="left:${g.x}px">${escapeHtml(g.label)}</div>`)
    .join("");

  const hasSelection = Boolean(selectedKey);
  const cardsHtml = graph.nodeList
    .map((node) => {
      const pos = canvasState.positions.get(node.key) || { x: 48, y: 64 };
      const isSelected = selectedKey === node.key;
      const isConnected = hasSelection && subgraph.connectedNodeKeys.has(node.key);
      const summary = summarize(node.summary);
      const classes = [
        "sol-canvas-node",
        `is-${node.type}`,
        isSelected ? "is-selected" : "",
        isConnected && !isSelected ? "is-connected" : "",
        hasSelection && !isConnected ? "is-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const showInPort = node.type !== "discovery";
      const showOutPort = node.type !== "intent";

      return `
        <article
          class="${classes}"
          data-sol-node-key="${escapeHtml(node.key)}"
          style="left:${pos.x}px;top:${pos.y}px;width:${CARD_WIDTH}px"
        >
          ${showInPort ? `<span class="sol-port sol-port-in" title="Drop wire here"></span>` : ""}
          <div class="sol-canvas-node-head">
            <span class="sol-stage-pill is-${escapeHtml(node.type)}">${escapeHtml(node.subType || node.type)}</span>
            ${node.status ? `<span class="sol-chip sol-chip-status">${escapeHtml(node.status)}</span>` : ""}
          </div>
          <h4 class="sol-node-title">${escapeHtml(node.title)}</h4>
          ${summary ? `<p class="sol-node-summary">${escapeHtml(summary)}</p>` : ""}
          ${showOutPort ? `<button type="button" class="sol-port sol-port-out" data-port-from="${escapeHtml(node.key)}" title="Drag to link to downstream card" aria-label="Wire link from ${escapeHtml(node.title)}"></button>` : ""}
        </article>
      `.trim();
    })
    .join("");

  host.innerHTML = `
    <div class="sol-canvas-shell" id="sol-canvas-shell">
      <div class="sol-canvas-toolbar">
        <div class="sol-canvas-zoom-group">
          <button type="button" class="btn btn-xs btn-secondary" id="sol-canvas-zoom-out" title="Zoom out">−</button>
          <span class="sol-canvas-zoom-label" id="sol-canvas-zoom-label">${Math.round(canvasState.zoom * 100)}%</span>
          <button type="button" class="btn btn-xs btn-secondary" id="sol-canvas-zoom-in" title="Zoom in">+</button>
          <button type="button" class="btn btn-xs btn-secondary" id="sol-canvas-fit">Fit</button>
          <button type="button" class="btn btn-xs btn-secondary" id="sol-canvas-reset">Auto-Layout</button>
        </div>
        <span class="muted sol-canvas-hint">Drag canvas to pan · Scroll to zoom · Drag cards · Drag ● port to wire</span>
      </div>
      <div class="sol-canvas-viewport" id="sol-canvas-viewport">
        <div class="sol-canvas-world" id="sol-canvas-world">
          ${guidesHtml}
          <svg class="sol-canvas-svg" id="sol-canvas-svg" width="2400" height="2400" aria-hidden="true"></svg>
          <div class="sol-canvas-nodes" id="sol-canvas-nodes">${cardsHtml}</div>
        </div>
      </div>
    </div>
  `.trim();

  const viewportEl = host.querySelector("#sol-canvas-viewport");
  const worldEl = host.querySelector("#sol-canvas-world");
  const svgEl = host.querySelector("#sol-canvas-svg");
  const zoomLabel = host.querySelector("#sol-canvas-zoom-label");
  if (!viewportEl || !worldEl || !svgEl) return;

  const cardHeightCache = new Map();
  worldEl.querySelectorAll("[data-sol-node-key]").forEach((el) => {
    const key = el.getAttribute("data-sol-node-key");
    if (key) cardHeightCache.set(key, el.offsetHeight || 92);
  });

  const applyTransform = () => {
    worldEl.style.transform = `translate(${canvasState.panX}px, ${canvasState.panY}px) scale(${canvasState.zoom})`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(canvasState.zoom * 100)}%`;
  };

  const renderEdges = () => {
    const paths = [];
    for (const edge of graph.edges) {
      const p1 = canvasState.positions.get(edge.fromKey);
      const p2 = canvasState.positions.get(edge.toKey);
      if (!p1 || !p2) continue;
      const isHighlighted = hasSelection && subgraph.connectedEdgeKeys.has(edge.key);
      if (edge.kind === "problem-intent" && edge.viaIdea && !isHighlighted) continue;
      const d = buildEdgePath(
        p1,
        p2,
        cardHeightCache.get(edge.fromKey) || 92,
        cardHeightCache.get(edge.toKey) || 92
      );
      const classes = [
        "sol-edge-path",
        `is-${edge.kind}`,
        edge.relation === "contradicts" ? "is-contradicts" : "",
        edge.kind === "problem-intent" && !edge.viaIdea ? "is-direct" : "",
        isHighlighted ? "is-highlighted" : "",
        hasSelection && !isHighlighted ? "is-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ");
      paths.push(`<path class="${classes}" d="${d}" />`);
    }
    paths.push(`<path class="sol-canvas-wire-preview hidden" id="sol-canvas-wire-preview" d="" />`);
    svgEl.innerHTML = paths.join("");
  };

  const fitToViewport = () => {
    if (graph.nodeList.length === 0) {
      canvasState.panX = 0;
      canvasState.panY = 0;
      canvasState.zoom = 1;
      applyTransform();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of graph.nodeList) {
      const pos = canvasState.positions.get(node.key);
      if (!pos) continue;
      const h = cardHeightCache.get(node.key) || 92;
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + CARD_WIDTH);
      maxY = Math.max(maxY, pos.y + h);
    }
    const vw = viewportEl.clientWidth || 1000;
    const vh = viewportEl.clientHeight || 600;
    const contentW = Math.max(200, maxX - minX + 80);
    const contentH = Math.max(200, maxY - minY + 80);
    const nextZoom = Math.min(1.15, Math.max(MIN_ZOOM, Math.min(vw / contentW, vh / contentH)));
    canvasState.zoom = Number(nextZoom.toFixed(2));
    canvasState.panX = Math.round((vw - (maxX - minX) * canvasState.zoom) / 2 - minX * canvasState.zoom);
    canvasState.panY = Math.round(Math.max(24, (vh - (maxY - minY) * canvasState.zoom) / 2 - minY * canvasState.zoom));
    applyTransform();
  };

  applyTransform();
  renderEdges();

  let interaction = null;

  const clientToWorld = (clientX, clientY) => {
    const rect = viewportEl.getBoundingClientRect();
    return {
      x: (clientX - rect.left - canvasState.panX) / canvasState.zoom,
      y: (clientY - rect.top - canvasState.panY) / canvasState.zoom,
    };
  };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const portBtn = e.target.closest(".sol-port-out");
    if (portBtn) {
      e.preventDefault();
      e.stopPropagation();
      const fromKey = portBtn.getAttribute("data-port-from");
      if (!fromKey) return;
      interaction = { type: "wire", fromKey };
      worldEl.querySelectorAll("[data-sol-node-key]").forEach((el) => {
        const targetKey = el.getAttribute("data-sol-node-key");
        el.classList.toggle("sol-can-drop", isValidLinkPair(fromKey, targetKey));
      });
      return;
    }

    const card = e.target.closest("[data-sol-node-key]");
    if (card) {
      e.preventDefault();
      const key = card.getAttribute("data-sol-node-key");
      const startPos = canvasState.positions.get(key) || { x: 48, y: 64 };
      interaction = {
        type: "card",
        key,
        card,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: startPos.x,
        origY: startPos.y,
        moved: false,
      };
      return;
    }

    e.preventDefault();
    interaction = {
      type: "pan",
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: canvasState.panX,
      origPanY: canvasState.panY,
    };
    viewportEl.classList.add("is-panning");
  };

  const onPointerMove = (e) => {
    if (!interaction) return;
    if (interaction.type === "pan") {
      canvasState.panX = interaction.origPanX + (e.clientX - interaction.startClientX);
      canvasState.panY = interaction.origPanY + (e.clientY - interaction.startClientY);
      applyTransform();
      return;
    }
    if (interaction.type === "card") {
      const dxClient = e.clientX - interaction.startClientX;
      const dyClient = e.clientY - interaction.startClientY;
      if (Math.hypot(dxClient, dyClient) > 4) {
        interaction.moved = true;
      }
      if (!interaction.moved) return;
      const nextX = Math.round(interaction.origX + dxClient / canvasState.zoom);
      const nextY = Math.round(interaction.origY + dyClient / canvasState.zoom);
      canvasState.positions.set(interaction.key, { x: nextX, y: nextY });
      interaction.card.style.left = `${nextX}px`;
      interaction.card.style.top = `${nextY}px`;
      renderEdges();
      return;
    }
    if (interaction.type === "wire") {
      const preview = svgEl.querySelector("#sol-canvas-wire-preview");
      const fromPos = canvasState.positions.get(interaction.fromKey);
      if (!preview || !fromPos) return;
      const cursor = clientToWorld(e.clientX, e.clientY);
      const x1 = fromPos.x + CARD_WIDTH;
      const y1 = fromPos.y + (cardHeightCache.get(interaction.fromKey) || 92) / 2;
      const dx = Math.max(40, Math.abs(cursor.x - x1) * 0.45);
      preview.classList.remove("hidden");
      preview.setAttribute(
        "d",
        `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(cursor.x - dx).toFixed(1)} ${cursor.y.toFixed(1)}, ${cursor.x.toFixed(1)} ${cursor.y.toFixed(1)}`
      );
    }
  };

  const onPointerUp = (e) => {
    if (!interaction) return;
    const current = interaction;
    interaction = null;
    viewportEl.classList.remove("is-panning");

    if (current.type === "card") {
      if (!current.moved && current.key) {
        callbacks.onSelectNode(current.key);
      }
      return;
    }
    if (current.type === "wire") {
      worldEl.querySelectorAll(".sol-can-drop").forEach((el) => el.classList.remove("sol-can-drop"));
      const preview = svgEl.querySelector("#sol-canvas-wire-preview");
      preview?.classList.add("hidden");
      const dropEl = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-sol-node-key]");
      const targetKey = dropEl?.getAttribute("data-sol-node-key");
      if (targetKey && isValidLinkPair(current.fromKey, targetKey)) {
        callbacks.onLinkNodes(current.fromKey, targetKey);
      }
    }
  };

  const onWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((canvasState.zoom * factor).toFixed(2))));
    if (nextZoom === canvasState.zoom) return;
    const rect = viewportEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const scaleRatio = nextZoom / canvasState.zoom;
    canvasState.panX = mx - (mx - canvasState.panX) * scaleRatio;
    canvasState.panY = my - (my - canvasState.panY) * scaleRatio;
    canvasState.zoom = nextZoom;
    applyTransform();
  };

  viewportEl.addEventListener("pointerdown", onPointerDown);
  viewportEl.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);

  host.querySelector("#sol-canvas-zoom-in")?.addEventListener("click", () => {
    canvasState.zoom = Math.min(MAX_ZOOM, Number((canvasState.zoom + 0.15).toFixed(2)));
    applyTransform();
  });
  host.querySelector("#sol-canvas-zoom-out")?.addEventListener("click", () => {
    canvasState.zoom = Math.max(MIN_ZOOM, Number((canvasState.zoom - 0.15).toFixed(2)));
    applyTransform();
  });
  host.querySelector("#sol-canvas-fit")?.addEventListener("click", fitToViewport);
  host.querySelector("#sol-canvas-reset")?.addEventListener("click", () => {
    syncPositions(graph, true);
    canvasState.panX = 0;
    canvasState.panY = 0;
    canvasState.zoom = 1;
    renderNodeCanvas({ host, graph, subgraph, selectedKey, callbacks });
  });

  host._solCanvasCleanup = () => {
    viewportEl.removeEventListener("pointerdown", onPointerDown);
    viewportEl.removeEventListener("wheel", onWheel);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };
}
