/**
 * @fileoverview Solutioning Variant 2: Opportunity Solution Tree (OST) hierarchical view.
 */

import { buildOstForest } from "../../core/solutioningGraph.js";
import { stripHtml } from "../../core/richText.js";
import { escapeHtml } from "../../core/utils.js";

let ostOrientation = "horizontal";

function summarize(text, maxLen = 78) {
  const clean = stripHtml(String(text || "")).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function nodeStateClasses(node, selectedKey, subgraph) {
  const hasSelection = Boolean(selectedKey);
  const isSelected = selectedKey === node.key;
  const isConnected = hasSelection && subgraph.connectedNodeKeys.has(node.key);
  return [
    "sol-ost-node",
    `is-${node.type}`,
    isSelected ? "is-selected" : "",
    isConnected && !isSelected ? "is-connected" : "",
    hasSelection && !isConnected ? "is-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function renderOstCard(node, selectedKey, subgraph, extraBadgeHtml = "") {
  const summary = summarize(node.summary);
  const stageLabels = {
    discovery: "Discovery",
    problem: node.subType || "Problem",
    idea: "Idea",
    intent: "Intent",
  };
  return `
    <button
      type="button"
      class="${nodeStateClasses(node, selectedKey, subgraph)}"
      data-sol-node-key="${escapeHtml(node.key)}"
    >
      <div class="sol-ost-node-top">
        <span class="sol-stage-pill is-${escapeHtml(node.type)}">${escapeHtml(stageLabels[node.type] || node.type)}</span>
        ${node.status ? `<span class="sol-chip sol-chip-status">${escapeHtml(node.status)}</span>` : ""}
        ${extraBadgeHtml}
      </div>
      <div class="sol-ost-node-title">${escapeHtml(node.title)}</div>
      ${summary ? `<div class="sol-ost-node-summary">${escapeHtml(summary)}</div>` : ""}
    </button>
  `.trim();
}

function renderTreeHtml(tree, selectedKey, subgraph) {
  const discHtml =
    tree.discoveries.length > 0
      ? tree.discoveries
          .map(({ node, relation, note }) => {
            const relBadge =
              relation === "contradicts"
                ? `<span class="sol-rel-pill is-contradicts">▼ Contradicts</span>`
                : `<span class="sol-rel-pill is-supports">▲ Supports</span>`;
            const noteHtml = note ? `<div class="sol-ost-note">${escapeHtml(note)}</div>` : "";
            return `<div class="sol-ost-leaf">${renderOstCard(node, selectedKey, subgraph, relBadge)}${noteHtml}</div>`;
          })
          .join("")
      : `<div class="sol-ost-empty-branch">No discovery evidence linked</div>`;

  const ideaBranchesHtml = tree.ideaBranches
    .map(({ idea, intents }) => {
      const intentsHtml =
        intents.length > 0
          ? `<div class="sol-ost-intent-list">
              ${intents
                .map((intent) => {
                  const isWinning =
                    idea.raw?.promotedIntentId === intent.id || intent.raw?.sourceIdeaId === idea.id;
                  const winBadge = isWinning
                    ? `<span class="sol-win-pill">★ Winning Path</span>`
                    : "";
                  return renderOstCard(intent, selectedKey, subgraph, winBadge);
                })
                .join("")}
            </div>`
          : `<div class="sol-ost-empty-leaf">Not promoted yet</div>`;
      return `
        <div class="sol-ost-idea-branch">
          ${renderOstCard(idea, selectedKey, subgraph)}
          <div class="sol-ost-connector" aria-hidden="true">→</div>
          ${intentsHtml}
        </div>
      `.trim();
    })
    .join("");

  const directHtml = tree.directIntents
    .map((intent) => {
      const badge = `<span class="sol-direct-pill">Direct</span>`;
      return `
        <div class="sol-ost-idea-branch is-direct">
          <div class="sol-ost-direct-stub">Direct Problem → Intent</div>
          <div class="sol-ost-connector" aria-hidden="true">⇢</div>
          <div class="sol-ost-intent-list">${renderOstCard(intent, selectedKey, subgraph, badge)}</div>
        </div>
      `.trim();
    })
    .join("");

  const rightBranchesHtml =
    ideaBranchesHtml || directHtml
      ? `${ideaBranchesHtml}${directHtml}`
      : `<div class="sol-ost-empty-branch">No candidate ideas or intents linked yet</div>`;

  return `
    <section class="sol-ost-tree">
      <div class="sol-ost-col sol-ost-discovery-col">
        <div class="sol-ost-col-label">Discovery Evidence (${tree.discoveries.length})</div>
        <div class="sol-ost-stack">${discHtml}</div>
      </div>
      <div class="sol-ost-connector-major" aria-hidden="true">→</div>
      <div class="sol-ost-col sol-ost-problem-col">
        <div class="sol-ost-col-label">Opportunity / Problem</div>
        ${renderOstCard(tree.problem, selectedKey, subgraph)}
      </div>
      <div class="sol-ost-connector-major" aria-hidden="true">→</div>
      <div class="sol-ost-col sol-ost-solutions-col">
        <div class="sol-ost-col-label">Ideas &amp; Winning Intents (${tree.ideaBranches.length})</div>
        <div class="sol-ost-branches">${rightBranchesHtml}</div>
      </div>
    </section>
  `.trim();
}

function renderOrphanGroup(title, nodes, selectedKey, subgraph) {
  if (nodes.length === 0) return "";
  return `
    <div class="sol-ost-orphan-group">
      <h4>${escapeHtml(title)} <span class="tag">${nodes.length}</span></h4>
      <div class="sol-ost-orphan-grid">
        ${nodes.map((n) => renderOstCard(n, selectedKey, subgraph)).join("")}
      </div>
    </div>
  `.trim();
}

export function renderOstTree({ host, graph, subgraph, selectedKey, callbacks }) {
  const forest = buildOstForest(graph);
  const orphanTotal =
    forest.unmappedDiscovery.length + forest.orphanIdeas.length + forest.unbackedIntents.length;

  const treesHtml =
    forest.trees.length > 0
      ? forest.trees.map((t) => renderTreeHtml(t, selectedKey, subgraph)).join("")
      : `<div class="sol-empty-state"><p class="muted">No Problems or Opportunities match the current filter.</p></div>`;

  const orphansHtml =
    orphanTotal > 0
      ? `
        <section class="sol-ost-orphans">
          <div class="sol-ost-orphans-header">
            <h3>Unmapped &amp; Gaps</h3>
            <span class="muted">Click any card to inspect and wire it into an Opportunity tree.</span>
          </div>
          ${renderOrphanGroup("Unmapped Discovery", forest.unmappedDiscovery, selectedKey, subgraph)}
          ${renderOrphanGroup("Orphan Ideas", forest.orphanIdeas, selectedKey, subgraph)}
          ${renderOrphanGroup("Unbacked Intents", forest.unbackedIntents, selectedKey, subgraph)}
        </section>
      `.trim()
      : "";

  host.innerHTML = `
    <div class="sol-ost-shell is-${ostOrientation}" id="sol-ost-shell">
      <div class="sol-ost-toolbar">
        <div class="sol-ost-stats">
          <span class="tag">${forest.trees.length} Opportunity Trees</span>
          <span class="tag">${orphanTotal} Unmapped Items</span>
        </div>
        <div class="segmented-control segmented-control-sm" role="group" aria-label="Tree Layout">
          <button type="button" class="seg-btn ${ostOrientation === "horizontal" ? "active" : ""}" data-ost-orient="horizontal">Horizontal</button>
          <button type="button" class="seg-btn ${ostOrientation === "vertical" ? "active" : ""}" data-ost-orient="vertical">Vertical</button>
        </div>
      </div>
      <div class="sol-ost-forest">${treesHtml}</div>
      ${orphansHtml}
    </div>
  `.trim();

  const shellEl = host.querySelector("#sol-ost-shell");
  if (!shellEl) return;

  shellEl.addEventListener("click", (e) => {
    const orientBtn = e.target.closest("[data-ost-orient]");
    if (orientBtn) {
      const next = orientBtn.getAttribute("data-ost-orient");
      if (next === "horizontal" || next === "vertical") {
        ostOrientation = next;
        renderOstTree({ host, graph, subgraph, selectedKey, callbacks });
      }
      return;
    }
    const card = e.target.closest("[data-sol-node-key]");
    if (card) {
      const key = card.getAttribute("data-sol-node-key");
      if (key) callbacks.onSelectNode(key);
    }
  });
}
