/**
 * @fileoverview Shared two-zone Provenance + Evidence inspector renderer and click
 * router for Objectives, Problems/Opportunities, Solutions (Ideas), and Intents.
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
    return String(timestampStr).slice(0, 10);
  }
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return String(timestampStr).slice(0, 10);
  }
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function renderProvenanceNodeHtml(node) {
  const type = String(node?.type || "");
  const id = String(node?.id || "");
  const title = String(node?.title || id || "Untitled");
  const isCurrent = Boolean(node?.isCurrent);
  const isMissing = Boolean(node?.missing);
  const typeLabel = getTypeLabel(node);

  if (isMissing && !isCurrent) {
    const missingKind = (typeLabel || "linked").toLowerCase();
    return `
      <div class="prov-node is-missing">
        <span class="lineage-missing-pill" title="${escapeHtml(id || title)}">⚠ Missing ${escapeHtml(missingKind)} record</span>
      </div>
    `.trim();
  }

  const labelHtml = `
    <div class="prov-node-meta">
      <span class="prov-type-label is-${escapeHtml(type)}">${escapeHtml(typeLabel)}</span>
      ${isCurrent ? `<span class="prov-current-label">· Current</span>` : ""}
    </div>
  `.trim();

  const titleHtml =
    !isCurrent && !isMissing
      ? `<button type="button" class="lineage-node-link prov-node-link" data-lineage-open-type="${escapeHtml(type)}" data-lineage-open-id="${escapeHtml(id)}">${escapeHtml(title)} ↗</button>`
      : `<span class="prov-node-title">${escapeHtml(title)}</span>`;

  return `
    <div class="prov-node${isCurrent ? " is-current" : ""}${isMissing ? " is-missing" : ""}">
      ${labelHtml}
      <div class="prov-node-title-row">${titleHtml}</div>
    </div>
  `.trim();
}

function renderEvidenceItemHtml(item) {
  const id = String(item?.id || "");
  const title = String(item?.title || id || "Untitled");
  const isMissing = Boolean(item?.missing);

  if (isMissing) {
    return `
      <div class="evidence-item is-missing">
        <span class="lineage-missing-pill" title="${escapeHtml(id || title)}">⚠ Missing discovery record</span>
      </div>
    `.trim();
  }

  const persona = typeof item?.persona === "string" ? item.persona.trim() : "";
  const subType = typeof item?.subType === "string" ? item.subType.trim() : "";
  const dateLabel = formatLineageDate(item?.timestamp, item?.timestampMs);
  const note = typeof item?.note === "string" ? item.note.trim() : "";
  const viaList = Array.isArray(item?.via) ? item.via : [];

  const metaParts = [];
  if (persona) metaParts.push(`@${escapeHtml(persona)}`);
  if (subType) metaParts.push(escapeHtml(subType));
  if (dateLabel !== "No date") metaParts.push(escapeHtml(dateLabel));

  const viaHtml = viaList
    .map((v) => {
      const label = v?.subType === "Opportunity" ? "Opportunity" : "Problem";
      return `<span class="evidence-via-pill" title="${escapeHtml(v?.title || "")}">via ${escapeHtml(label)}</span>`;
    })
    .join("");

  return `
    <div class="evidence-item">
      <div class="evidence-item-title-row">
        <button type="button" class="lineage-node-link evidence-item-link" data-lineage-open-type="discovery" data-lineage-open-id="${escapeHtml(id)}">${escapeHtml(title)} ↗</button>
      </div>
      ${
        metaParts.length > 0 || viaHtml
          ? `<div class="evidence-item-meta">${metaParts.join(" · ")}${viaHtml}</div>`
          : ""
      }
      ${note ? `<p class="evidence-item-quote">"${escapeHtml(note)}"</p>` : ""}
    </div>
  `.trim();
}

function renderEvidenceGroupHtml(key, icon, label, items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  return `
    <div class="evidence-group is-${escapeHtml(key)}">
      <div class="evidence-group-header">${escapeHtml(icon)} ${escapeHtml(label)} (${items.length})</div>
      <div class="evidence-group-list">
        ${items.map(renderEvidenceItemHtml).join("")}
      </div>
    </div>
  `.trim();
}

/**
 * Renders the two-zone Provenance + Evidence inspector panel.
 *
 * @param {import("../core/lineage.js").ProvenanceResult} provenance
 * @param {import("../core/lineage.js").EvidenceGroupsResult} evidence
 * @param {{ showViewInTree?: boolean, treeTargetType?: string, treeTargetId?: string }} [options]
 */
export function renderProvenanceEvidenceHtml(provenance, evidence, options = {}) {
  const provNodes = Array.isArray(provenance?.nodes) ? provenance.nodes : [];
  const counts = evidence?.counts || { contradicts: 0, supports: 0, context: 0, total: 0 };

  const treeType = options?.treeTargetType || provenance?.targetType || "";
  const treeId = options?.treeTargetId || provenance?.targetId || "";
  const viewInTreeHtml =
    options?.showViewInTree && treeType && treeId
      ? `<button type="button" class="prov-tree-link" data-lineage-tree-type="${escapeHtml(treeType)}" data-lineage-tree-id="${escapeHtml(treeId)}">View in Tree ↗</button>`
      : "";

  const summaryParts = [];
  if (counts.contradicts > 0) summaryParts.push(`${counts.contradicts} contradicts`);
  if (counts.supports > 0) summaryParts.push(`${counts.supports} supports`);
  if (counts.context > 0) summaryParts.push(`${counts.context} context`);
  const summaryHtml =
    summaryParts.length > 0
      ? `<span class="evidence-summary">${escapeHtml(summaryParts.join(" · "))}</span>`
      : "";

  const provZoneHtml = `
    <div class="lineage-zone prov-zone">
      <div class="lineage-header">
        <span class="lineage-heading">Provenance</span>
        ${viewInTreeHtml}
      </div>
      ${
        provNodes.length > 0
          ? `<div class="prov-chain">${provNodes.map(renderProvenanceNodeHtml).join("")}</div>`
          : `<p class="muted lineage-empty">No provenance available.</p>`
      }
    </div>
  `.trim();

  const groupsHtml = [
    renderEvidenceGroupHtml("contradicts", "▼", "Contradicts", evidence?.contradicts || []),
    renderEvidenceGroupHtml("supports", "▲", "Supports", evidence?.supports || []),
    renderEvidenceGroupHtml("context", "•", "Context", evidence?.context || []),
  ]
    .filter(Boolean)
    .join("");

  const evidenceZoneHtml = `
    <div class="lineage-zone evidence-zone">
      <div class="lineage-header">
        <span class="lineage-heading">Evidence</span>
        ${summaryHtml}
      </div>
      ${
        counts.total > 0
          ? `<div class="evidence-groups">${groupsHtml}</div>`
          : `<p class="muted lineage-empty">No upstream evidence linked yet.</p>`
      }
    </div>
  `.trim();

  return `<div class="lineage-panel">${provZoneHtml}${evidenceZoneHtml}</div>`;
}

export function handleLineageTimelineClick(event, handlers = {}) {
  const treeBtn = event?.target?.closest?.("[data-lineage-tree-type][data-lineage-tree-id]");
  if (treeBtn) {
    const type =
      treeBtn.dataset?.lineageTreeType ?? treeBtn.getAttribute?.("data-lineage-tree-type") ?? "";
    const id =
      treeBtn.dataset?.lineageTreeId ?? treeBtn.getAttribute?.("data-lineage-tree-id") ?? "";
    if (id && handlers?.openInTree) {
      handlers.openInTree(type, id);
      return true;
    }
  }

  const btn = event?.target?.closest?.("[data-lineage-open-type][data-lineage-open-id]");
  if (!btn) return false;
  const type = btn.dataset?.lineageOpenType ?? btn.getAttribute?.("data-lineage-open-type") ?? "";
  const id = btn.dataset?.lineageOpenId ?? btn.getAttribute?.("data-lineage-open-id") ?? "";
  if (!id) return false;

  if (type === "objective") {
    handlers?.openObjectiveById?.(id);
    return true;
  }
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
