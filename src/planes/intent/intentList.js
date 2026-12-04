/**
 * @fileoverview Intent list pane: rolling quarter filter buttons, product datalist,
 * compact/grouped-by-product rendering, and intent card selection.
 *
 * Guidelines & Agent Considerations:
 * - Selection clicks flush pending inspector saves and trigger `renderInspector()` via
 *   `registerIntentListHooks()` to avoid a circular dependency with `intentInspector.js`.
 * - View toggles (`intentGroupByProduct`, `intentCompact`) persist via `saveViewPrefs()`.
 */

import { store, ui, els, saveViewPrefs } from "../../core/state.js";
import { getRollingQuarters, groupItemsByProduct, formatSpan, formatStatus, escapeHtml } from "../../core/utils.js";
import { getFilteredIntents } from "./intentStore.js";

let inspectorHooks = {};

export function registerIntentListHooks(hooks) {
  inspectorHooks = hooks || {};
}

export function renderQuarterFilters() {
  const container = document.getElementById("horizon-filters");
  if (!container) return;
  const quarters = getRollingQuarters();
  container.innerHTML = `<button class="seg-btn active" data-horizon="all">All</button>` +
    quarters.map((q) => `<button class="seg-btn" data-horizon="q${q}">Q${q}</button>`).join("");
  els.horizonBtns = container.querySelectorAll(".seg-btn");
}

export function renderProductDatalist() {
  const dl = document.getElementById("product-datalist");
  if (!dl) return;
  const products = Array.from(
    new Set(store.state.intents.map((i) => (i.product || "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  dl.innerHTML = products.map((p) => `<option value="${escapeHtml(p)}"></option>`).join("");
}

function buildIntentCardEl(item) {
  const card = document.createElement("article");
  card.className = "intent-card" +
    (item.id === ui.selectedId ? " selected" : "") +
    (item.status === "done" ? " is-done" : "");

  const waitingHtml = item.waitingOn
    ? `<span class="waiting-on">→ ${escapeHtml(item.waitingOn)}</span>`
    : `<span class="muted">No next action</span>`;

  const spanLabel = formatSpan(item);
  const epicCount = (item.epics || []).length;
  const productBadge = !ui.intentGroupByProduct && item.product
    ? `<span class="badge badge-product">${escapeHtml(item.product)}</span>`
    : "";

  card.innerHTML = `
    <div class="card-top">
      <h3 class="card-title">${escapeHtml(item.title)}</h3>
      <div class="card-badges">
        ${productBadge}
        ${epicCount ? `<span class="badge badge-epic-count">${epicCount} ${epicCount === 1 ? "epic" : "epics"}</span>` : ""}
        ${spanLabel ? `<span class="badge badge-horizon">${escapeHtml(spanLabel)}</span>` : ""}
        <span class="badge badge-${escapeHtml(item.status)}">${escapeHtml(formatStatus(item.status))}</span>
      </div>
    </div>
    ${item.why ? `<p class="card-why">${escapeHtml(item.why)}</p>` : ""}
    <div class="card-meta">
      <div>${waitingHtml}</div>
    </div>
  `;

  card.addEventListener("click", () => {
    inspectorHooks.flushPendingIntentSave?.();
    ui.selectedId = item.id;
    renderIntentList();
    inspectorHooks.renderInspector?.();
  });

  return card;
}

export function syncIntentControls() {
  const groupBtn = document.getElementById("btn-intent-group-product");
  if (groupBtn) {
    groupBtn.classList.toggle("active", ui.intentGroupByProduct);
    groupBtn.setAttribute("aria-pressed", ui.intentGroupByProduct ? "true" : "false");
  }
  const compactBtn = document.getElementById("btn-intent-compact");
  if (compactBtn) {
    compactBtn.classList.toggle("active", ui.intentCompact);
    compactBtn.setAttribute("aria-pressed", ui.intentCompact ? "true" : "false");
  }
}

export function renderIntentList() {
  els.intentList.classList.toggle("is-compact", ui.intentCompact);
  const items = getFilteredIntents();
  if (!items.length) {
    els.intentList.innerHTML = `
      <div class="placeholder-panel">
        <p class="muted">No intents match the current filter.</p>
      </div>
    `;
    return;
  }

  els.intentList.innerHTML = "";
  if (!ui.intentGroupByProduct) {
    items.forEach((item) => els.intentList.appendChild(buildIntentCardEl(item)));
    return;
  }

  const groups = groupItemsByProduct(items, (it) => it.product);
  groups.forEach((group) => {
    const isCollapsed = ui.collapsedProducts.has(group.key);
    const hdr = document.createElement("div");
    hdr.className = "intent-group-header";
    hdr.setAttribute("role", "button");
    hdr.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    hdr.innerHTML = `
      <div class="intent-group-left">
        <span>${isCollapsed ? "▸" : "▾"}</span>
        <span>${escapeHtml(group.label)}</span>
      </div>
      <span class="intent-group-count">${group.items.length}</span>
    `;
    hdr.addEventListener("click", () => {
      if (ui.collapsedProducts.has(group.key)) {
        ui.collapsedProducts.delete(group.key);
      } else {
        ui.collapsedProducts.add(group.key);
      }
      renderIntentList();
    });
    els.intentList.appendChild(hdr);

    if (!isCollapsed) {
      group.items.forEach((item) => els.intentList.appendChild(buildIntentCardEl(item)));
    }
  });
}

export function bindIntentListEvents() {
  els.horizonBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.horizonFilter = btn.dataset.horizon;
      els.horizonBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderIntentList();
    });
  });

  els.statusBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.statusFilter = btn.dataset.status;
      els.statusBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderIntentList();
    });
  });

  document.getElementById("btn-intent-group-product")?.addEventListener("click", () => {
    ui.intentGroupByProduct = !ui.intentGroupByProduct;
    saveViewPrefs();
    syncIntentControls();
    renderIntentList();
  });

  document.getElementById("btn-intent-compact")?.addEventListener("click", () => {
    ui.intentCompact = !ui.intentCompact;
    saveViewPrefs();
    syncIntentControls();
    renderIntentList();
  });
}
