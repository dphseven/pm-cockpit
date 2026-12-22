/**
 * @fileoverview Shared Upstream Lineage timeline renderer and click router for
 * Problems/Opportunities, Ideas, and Intents inspectors.
 *
 * Guidelines & Agent Considerations:
 * - Lives in `src/ui/`: MUST ONLY import from `../core/utils.js` (never import from `planes/`).
 * - Escape all dynamic node values with `escapeHtml()` before HTML interpolation.
 * - Cross-plane navigation clicks are routed via injected `handlers` passed to
 *   `handleLineageTimelineClick()`.
 */

import { escapeHtml } from "../core/utils.js";

function capitalize(str) {
  const s = String(str || "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

function getTypeLabel(node) {
  if (node?.type === "problem" && node?.subType === "Opportunity") {
    return "Opportunity";
  }
  if (node?.type === "idea") {
    return "Solution";
  }
  return capitalize(node?.type || "");
}

export function formatLineageDate(timestampStr, timestampMs) {
  if (timestampMs === null || timestampMs === undefined || !timestampStr) {
    return "No date";
  }
  const ms = Number(timestampMs);
  if (!Number.isFinite(ms)) {
    return String(timestampStr).slice(0, 10) || "No date";
  }
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return String(timestampStr).slice(0, 10) || "No date";
  }
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function renderLineageNodeHtml(node) {
  const type = String(node?.type || "");
  const id = String(node?.id || "");
  const title = String(node?.title || id || "Untitled");
  const isCurrent = Boolean(node?.isCurrent);
  const isMissing = Boolean(node?.missing);
  const status = typeof node?.status === "string" ? node.status.trim() : "";
  const persona = typeof node?.persona === "string" ? node.persona.trim() : "";
  const relation = node?.relation === "supports" || node?.relation === "contradicts" ? node.relation : "";
  const note = typeof node?.note === "string" ? node.note.trim() : "";
  const dateLabel = formatLineageDate(node?.timestamp, node?.timestampMs);
  const typeLabel = getTypeLabel(node);

  const nodeClasses = [
    "lineage-node",
    isCurrent ? "is-current" : "",
    isMissing ? "is-missing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (isMissing && !isCurrent) {
    const missingKind = (typeLabel || "linked").toLowerCase();
    return `
    <div class="${nodeClasses}">
      <div class="lineage-rail" aria-hidden="true"><span class="lineage-dot"></span></div>
      <div class="lineage-missing-inline">
        <span class="lineage-missing-pill" title="${escapeHtml(id || title)}">⚠ Missing ${escapeHtml(missingKind)} record</span>
      </div>
    </div>
  `.trim();
  }

  const relationBadge =
    relation === "supports"
      ? `<span class="lineage-rel-badge is-supports">▲ Supports</span>`
      : relation === "contradicts"
        ? `<span class="lineage-rel-badge is-contradicts">▼ Contradicts</span>`
        : "";

  const titleHtml =
    !isCurrent && !isMissing
      ? `<button type="button" class="lineage-node-link" data-lineage-open-type="${escapeHtml(type)}" data-lineage-open-id="${escapeHtml(id)}">${escapeHtml(title)} ↗</button>`
      : `<span class="lineage-node-title">${escapeHtml(title)}</span>`;

  return `
    <div class="${nodeClasses}">
      <div class="lineage-rail" aria-hidden="true"><span class="lineage-dot"></span></div>
      <div class="lineage-content">
        <div class="lineage-meta-row">
          <span class="lineage-type-badge is-${escapeHtml(type)}">${escapeHtml(typeLabel)}</span>
          <span class="lineage-date">${escapeHtml(dateLabel)}</span>
          ${status ? `<span class="lineage-status-badge">${escapeHtml(status)}</span>` : ""}
          ${persona ? `<span class="lineage-persona-tag">@${escapeHtml(persona)}</span>` : ""}
          ${relationBadge}
          ${isCurrent ? `<span class="lineage-current-pill">Current</span>` : ""}
        </div>
        <div class="lineage-title-row">${titleHtml}</div>
        ${note ? `<p class="lineage-node-note">${escapeHtml(note)}</p>` : ""}
      </div>
    </div>
  `.trim();
}

export function renderLineageTimelineHtml(lineageResult, options = {}) {
  const nodes = Array.isArray(lineageResult?.nodes) ? lineageResult.nodes : [];
  const upstreamCount = nodes.filter((n) => !n?.isCurrent).length;
  const headerHtml = options?.hideHeader
    ? ""
    : `<div class="lineage-header"><span class="lineage-heading">Upstream Lineage</span><span class="tag">${upstreamCount}</span></div>`;

  if (upstreamCount === 0) {
    return `<div class="lineage-timeline">${headerHtml}<p class="muted lineage-empty">No upstream evidence linked yet.</p></div>`;
  }

  const listHtml = nodes.map(renderLineageNodeHtml).join("");
  return `<div class="lineage-timeline">${headerHtml}<div class="lineage-list">${listHtml}</div></div>`;
}

export function handleLineageTimelineClick(event, handlers = {}) {
  const btn = event?.target?.closest?.("[data-lineage-open-type][data-lineage-open-id]");
  if (!btn) return false;
  const type = btn.dataset?.lineageOpenType ?? btn.getAttribute?.("data-lineage-open-type") ?? "";
  const id = btn.dataset?.lineageOpenId ?? btn.getAttribute?.("data-lineage-open-id") ?? "";
  if (!id) return false;

  if (type === "discovery") {
    handlers?.openDiscoveryById?.(id);
    return true;
  }
  if (type === "problem") {
    handlers?.openProblemById?.(id);
    return true;
  }
  if (type === "idea") {
    handlers?.openIdeaById?.(id);
    return true;
  }
  if (type === "intent") {
    handlers?.openIntentById?.(id);
    return true;
  }
  return false;
}
