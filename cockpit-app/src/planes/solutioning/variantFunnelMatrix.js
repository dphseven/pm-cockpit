/**
 * @fileoverview Solutioning Variant 4: Funnel & Evidence Traceability Matrix + Gap Radar.
 */

import { computeFunnelMetrics } from "../../core/solutioningGraph.js";
import { stripHtml } from "../../core/richText.js";
import { escapeHtml } from "../../core/utils.js";

let activeAuditTab = "matrix";
let activeGapBucket = "unbackedIntents";

const GAP_BUCKETS = [
  { key: "unbackedIntents", label: "Unbacked Intents", desc: "Intents with zero upstream discovery evidence" },
  { key: "unaddressedProblems", label: "Unaddressed Problems", desc: "Opportunities/problems with no ideas or intents" },
  { key: "orphanIdeas", label: "Orphan Ideas", desc: "Ideas not linked to any problem or opportunity" },
  { key: "unmappedDiscovery", label: "Unmapped Discovery", desc: "Discovery learnings not tied to a problem yet" },
];

function renderNodePills(nodes, selectedKey) {
  if (!nodes || nodes.length === 0) {
    return `<span class="muted">—</span>`;
  }
  return nodes
    .map((n) => {
      const isSelected = selectedKey === n.key;
      return `<button type="button" class="sol-matrix-pill is-${escapeHtml(n.type)} ${isSelected ? "is-selected" : ""}" data-sol-node-key="${escapeHtml(n.key)}">${escapeHtml(n.title)}</button>`;
    })
    .join("");
}

export function renderFunnelMatrix({ host, graph, subgraph, selectedKey, callbacks }) {
  const metrics = computeFunnelMetrics(graph);
  const maxCount = Math.max(
    1,
    metrics.counts.discovery,
    metrics.counts.problem,
    metrics.counts.idea,
    metrics.counts.intent
  );

  const funnelStages = [
    {
      key: "discovery",
      label: "Discovery",
      count: metrics.counts.discovery,
      rateLabel: `${metrics.rates.discoveryToProblem}% mapped`,
    },
    {
      key: "problem",
      label: "Problems & Opps",
      count: metrics.counts.problem,
      rateLabel: `${metrics.rates.problemBackedByDiscovery}% evidence-backed · ${metrics.rates.problemToIdea}% ideated`,
    },
    {
      key: "idea",
      label: "Ideas",
      count: metrics.counts.idea,
      rateLabel: `${metrics.rates.ideaToIntent}% promoted`,
    },
    {
      key: "intent",
      label: "Intents",
      count: metrics.counts.intent,
      rateLabel: `${metrics.rates.intentBackedByDiscovery}% discovery-backed`,
    },
  ];

  const funnelHtml = funnelStages
    .map((stage) => {
      const pct = Math.max(6, Math.round((stage.count / maxCount) * 100));
      return `
        <div class="sol-funnel-step">
          <div class="sol-funnel-step-meta">
            <span class="sol-stage-pill is-${stage.key}">${escapeHtml(stage.label)}</span>
            <strong>${stage.count}</strong>
          </div>
          <div class="sol-funnel-bar-track">
            <div class="sol-funnel-bar-fill is-${stage.key}" style="width:${pct}%"></div>
          </div>
          <div class="sol-funnel-rate">${escapeHtml(stage.rateLabel)}</div>
        </div>
      `.trim();
    })
    .join("");

  const totalGaps =
    metrics.gaps.unbackedIntents.length +
    metrics.gaps.unaddressedProblems.length +
    metrics.gaps.orphanIdeas.length +
    metrics.gaps.unmappedDiscovery.length;

  const gapCardsHtml = GAP_BUCKETS.map((bucket) => {
    const items = metrics.gaps[bucket.key] || [];
    const isActive = activeAuditTab === "gaps" && activeGapBucket === bucket.key;
    return `
      <button
        type="button"
        class="sol-gap-card ${isActive ? "is-active" : ""} ${items.length === 0 ? "is-clear" : ""}"
        data-gap-bucket="${escapeHtml(bucket.key)}"
      >
        <div class="sol-gap-card-top">
          <span class="sol-gap-label">${escapeHtml(bucket.label)}</span>
          <span class="sol-gap-count">${items.length}</span>
        </div>
        <p class="sol-gap-desc">${escapeHtml(bucket.desc)}</p>
      </button>
    `.trim();
  }).join("");

  const matrixRowsHtml =
    metrics.matrixRows.length > 0
      ? metrics.matrixRows
          .map((row) => {
            const strengthClass = row.strength.toLowerCase();
            const isSelected = selectedKey === row.intent.key || subgraph.connectedNodeKeys.has(row.intent.key);
            const isDimmed = Boolean(selectedKey) && !isSelected;
            return `
              <tr class="${selectedKey === row.intent.key ? "is-selected" : ""} ${isDimmed ? "is-dimmed" : ""}">
                <td>
                  <button type="button" class="sol-matrix-intent-btn" data-sol-node-key="${escapeHtml(row.intent.key)}">
                    ${escapeHtml(row.intent.title)}
                  </button>
                  ${row.intent.status ? `<span class="sol-chip sol-chip-status">${escapeHtml(row.intent.status)}</span>` : ""}
                </td>
                <td><div class="sol-matrix-pill-list">${renderNodePills(row.ideas, selectedKey)}</div></td>
                <td><div class="sol-matrix-pill-list">${renderNodePills(row.problems, selectedKey)}</div></td>
                <td>
                  <div class="sol-matrix-pill-list">${renderNodePills(row.discoveries, selectedKey)}</div>
                  ${row.contradictsCount > 0 ? `<span class="sol-rel-pill is-contradicts">▼ ${row.contradictsCount} contradicts</span>` : ""}
                </td>
                <td>
                  <span class="sol-strength-badge is-${strengthClass}">${escapeHtml(row.strength)}</span>
                </td>
                <td>
                  <button type="button" class="btn btn-xs btn-secondary" data-sol-node-key="${escapeHtml(row.intent.key)}">Inspect</button>
                </td>
              </tr>
            `.trim();
          })
          .join("")
      : `<tr><td colspan="6" class="muted">No Intents match the current filter.</td></tr>`;

  const activeBucketMeta = GAP_BUCKETS.find((b) => b.key === activeGapBucket) || GAP_BUCKETS[0];
  const activeGapItems = metrics.gaps[activeGapBucket] || [];
  const gapAuditHtml =
    activeGapItems.length > 0
      ? activeGapItems
          .map((node) => {
            const summary = stripHtml(node.summary || "").trim();
            return `
              <div class="sol-gap-row ${selectedKey === node.key ? "is-selected" : ""}">
                <div class="sol-gap-row-info">
                  <div class="sol-gap-row-head">
                    <span class="sol-stage-pill is-${escapeHtml(node.type)}">${escapeHtml(node.subType || node.type)}</span>
                    <strong>${escapeHtml(node.title)}</strong>
                  </div>
                  ${summary ? `<p class="muted sol-gap-row-summary">${escapeHtml(summary.slice(0, 140))}</p>` : ""}
                </div>
                <button type="button" class="btn btn-xs btn-primary" data-sol-node-key="${escapeHtml(node.key)}">Inspect &amp; Link</button>
              </div>
            `.trim();
          })
          .join("")
      : `<p class="muted sol-gap-empty">Zero items in ${escapeHtml(activeBucketMeta.label)} — looking sharp!</p>`;

  host.innerHTML = `
    <div class="sol-matrix-shell" id="sol-matrix-shell">
      <div class="sol-matrix-top">
        <div class="sol-hero-kpi">
          <div class="sol-hero-eyebrow">DISCOVERY-BACKED INTENTS</div>
          <div class="sol-hero-value">${metrics.rates.intentBackedByDiscovery}%</div>
          <div class="sol-hero-sub">${metrics.counts.intent - metrics.gaps.unbackedIntents.length} of ${metrics.counts.intent} intents trace back to discovery</div>
        </div>
        <div class="sol-funnel-grid">${funnelHtml}</div>
      </div>

      <div class="sol-gap-radar">${gapCardsHtml}</div>

      <div class="sol-audit-panel">
        <div class="sol-audit-header">
          <div class="segmented-control segmented-control-sm" role="tablist" aria-label="Evidence Audit Views">
            <button type="button" class="seg-btn ${activeAuditTab === "matrix" ? "active" : ""}" data-audit-tab="matrix">Intent Traceability (${metrics.matrixRows.length})</button>
            <button type="button" class="seg-btn ${activeAuditTab === "gaps" ? "active" : ""}" data-audit-tab="gaps">Gap Audit (${totalGaps})</button>
          </div>
          ${activeAuditTab === "gaps" ? `<span class="muted">Showing: <strong>${escapeHtml(activeBucketMeta.label)}</strong></span>` : ""}
        </div>

        ${
          activeAuditTab === "matrix"
            ? `
              <div class="sol-matrix-table-wrap">
                <table class="sol-matrix-table">
                  <thead>
                    <tr>
                      <th>Intent</th>
                      <th>Solutioning Idea(s)</th>
                      <th>Problems / Opps</th>
                      <th>Discovery Evidence</th>
                      <th>Strength</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>${matrixRowsHtml}</tbody>
                </table>
              </div>
            `.trim()
            : `<div class="sol-gap-audit-list">${gapAuditHtml}</div>`
        }
      </div>
    </div>
  `.trim();

  const shellEl = host.querySelector("#sol-matrix-shell");
  if (!shellEl) return;

  shellEl.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-audit-tab]");
    if (tabBtn) {
      const next = tabBtn.getAttribute("data-audit-tab");
      if (next === "matrix" || next === "gaps") {
        activeAuditTab = next;
        renderFunnelMatrix({ host, graph, subgraph, selectedKey, callbacks });
      }
      return;
    }

    const gapBtn = e.target.closest("[data-gap-bucket]");
    if (gapBtn) {
      const bucket = gapBtn.getAttribute("data-gap-bucket");
      if (bucket) {
        activeGapBucket = bucket;
        activeAuditTab = "gaps";
        renderFunnelMatrix({ host, graph, subgraph, selectedKey, callbacks });
      }
      return;
    }

    const nodeBtn = e.target.closest("[data-sol-node-key]");
    if (nodeBtn) {
      const key = nodeBtn.getAttribute("data-sol-node-key");
      if (key) callbacks.onSelectNode(key);
    }
  });
}
