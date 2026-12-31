/**
 * @fileoverview Intent inspector pane: form rendering, debounced autosave (600ms),
 * linked docs editor with URL name inference, and Jira epic assignment/span overrides.
 *
 * Guidelines & Agent Considerations:
 * - Always call `flushPendingIntentSave()` before switching intents or views so
 *   debounced edits are committed.
 * - `assignEpicToIntent()` enforces 1-Intent-to-N-Epics ownership by unlinking an epic
 *   from any previous parent intent before attaching it to the target intent.
 * - `syncJiraEpicsToIntents()` is invoked after Jira syncs via `main.js` hooks to keep
 *   cached epic summaries and PI spans aligned.
 */

import { loadJiraAdapter } from "../../core/adapterLoader.js";
import { store, ui, els } from "../../core/state.js";
import { isSafeUrl, escapeHtml, normalizeEpicsList } from "../../core/utils.js";
import { normalizeSpanInput } from "../../core/span.js";
import { sanitizeTodoHtml, attachRichTextBehaviors } from "../../core/richText.js";
import { buildLineageIndex, getProvenanceChain, getEvidenceGroups } from "../../core/lineage.js";
import { render } from "../../ui/navigation.js";
import { renderProvenanceEvidenceHtml, handleLineageTimelineClick } from "../../ui/lineageTimeline.js";
import { createIntentItem, patchIntentItem, deleteIntentItem } from "./intentStore.js";

/** @type {Set<string>} */
const dirtyIntentIds = new Set();
import { renderProductDatalist, renderIntentList } from "./intentList.js";

const { getIssueBrowseUrl } = await loadJiraAdapter();

let inspectorCallbacks = {};

export function registerInspectorCallbacks(cb) {
  inspectorCallbacks = cb || {};
}

function updateWhyCharCount() {
  const countEl = document.getElementById("field-why-count");
  if (!countEl || !els.fieldWhy) return;
  const len = els.fieldWhy.value.trim().length;
  countEl.textContent = `${len} / 125`;
  countEl.classList.toggle("is-over", len > 125);
}

export function renderInspector() {
  const item = store.state.intents.find((i) => i.id === ui.selectedId);
  if (!item) {
    els.inspectorEmpty.classList.remove("hidden");
    els.inspectorForm.classList.add("hidden");
    return;
  }

  els.inspectorEmpty.classList.add("hidden");
  els.inspectorForm.classList.remove("hidden");
  els.inspectorModeLabel.textContent = "EDIT INTENT";
  els.fieldId.value = item.id;
  els.fieldTitle.value = item.title || "";
  els.fieldStart.value = item.start || "";
  els.fieldEnd.value = item.end || "";
  if (els.fieldSdlcStage) els.fieldSdlcStage.value = item.sdlcStage || "";
  els.fieldStatus.value = item.status || "not-started";
  if (els.fieldProduct) els.fieldProduct.value = item.product || "";
  renderProductDatalist();
  els.fieldTeam.value = item.team || "";
  els.fieldEngLead.value = item.engLead || "";
  els.fieldWhy.value = item.why || "";
  updateWhyCharCount();
  if (els.fieldScope) els.fieldScope.innerHTML = sanitizeTodoHtml(item.scope || "");
  els.fieldWaiting.value = item.waitingOn || "";
  ui.draftDocs = (item.docs || []).map((d, idx) => ({
    id: d.id || `doc-${idx}-${Date.now().toString(36)}`,
    name: d.name || "",
    url: d.url || "",
    editing: false,
  }));
  renderInspectorDocs();
  document.getElementById("epic-assign-popover")?.classList.add("hidden");
  renderInspectorEpics(item);
  renderInspectorLineage(item);
  els.saveFeedback.classList.remove("is-saving");
  els.saveFeedback.textContent = "";
}

function renderInspectorLineage(item) {
  const container = document.getElementById("field-lineage-timeline");
  if (!container) return;
  if (!item || !item.id) {
    container.innerHTML = "";
    return;
  }
  const lineageIndex = buildLineageIndex({
    objectives: store.objectivesState?.objectives || [],
    discovery: store.discoveryState?.entries || [],
    problems: store.problemsState?.problems || [],
    ideas: store.ideasState?.ideas || [],
    intents: store.state?.intents || [],
  });
  container.innerHTML = renderProvenanceEvidenceHtml(
    getProvenanceChain("intent", item.id, lineageIndex),
    getEvidenceGroups("intent", item.id, lineageIndex),
    {
      showViewInTree: true,
      treeTargetType: "intent",
      treeTargetId: item.id,
    }
  );
}

function getKnownEpicsFromJira() {
  const map = new Map();
  store.jiraState.issues
    .filter((i) => /epic/i.test(i.type || ""))
    .forEach((i) => map.set(i.key, { key: i.key, summary: i.summary, status: i.status || "In Progress" }));
  return Array.from(map.values());
}

function getEpicOwnerMap() {
  const map = new Map();
  store.state.intents.forEach((intent) => {
    normalizeEpicsList(intent.epics).forEach((ep) => {
      if (!map.has(ep.key)) map.set(ep.key, intent);
    });
  });
  return map;
}

export async function assignEpicToIntent(intentId, epicObj) {
  const key = String(epicObj?.key || "").trim().toUpperCase();
  if (!key) return;
  const summary = (epicObj?.summary || "").trim();

  for (const intent of store.state.intents) {
    if (intent.id !== intentId && Array.isArray(intent.epics)) {
      const before = intent.epics.length;
      const nextEpics = normalizeEpicsList(intent.epics).filter((e) => e.key !== key);
      if (nextEpics.length !== before) {
        await patchIntentItem(intent, { epics: nextEpics });
      }
    }
  }

  const target = store.state.intents.find((i) => i.id === intentId);
  if (!target) return;
  const list = normalizeEpicsList(target.epics);
  if (!list.some((e) => e.key === key)) {
    const live = store.jiraState.issues.find((i) => String(i.key || "").toUpperCase() === key);
    const start = String(epicObj?.start || live?.start || "").trim();
    const end = String(epicObj?.end || live?.end || start).trim();
    list.push({ key, summary, start, end });
  }
  await patchIntentItem(target, { epics: list });
  renderIntentList();
  if (ui.selectedId === intentId) {
    renderInspectorEpics(target);
  }
}

export async function syncJiraEpicsToIntents() {
  if (!Array.isArray(store.jiraState?.issues) || !Array.isArray(store.state?.intents)) return;
  const jiraByKey = new Map(store.jiraState.issues.map((iss) => [String(iss.key || "").toUpperCase(), iss]));
  let anyChanged = false;

  for (const intent of store.state.intents) {
    if (!Array.isArray(intent.epics) || intent.epics.length === 0) continue;
    const list = normalizeEpicsList(intent.epics);
    let itemChanged = false;
    list.forEach((ep) => {
      const live = jiraByKey.get(ep.key);
      if (!live) return;
      if (live.summary && live.summary !== ep.summary) {
        ep.summary = live.summary;
        itemChanged = true;
      }
      if (live.start || live.end) {
        const nextStart = live.start || live.end;
        const nextEnd = live.end || live.start;
        if (ep.start !== nextStart || ep.end !== nextEnd) {
          ep.start = nextStart;
          ep.end = nextEnd;
          itemChanged = true;
        }
      }
    });
    if (itemChanged) {
      anyChanged = true;
      await patchIntentItem(intent, { epics: list });
    }
  }

  if (anyChanged) {
    render();
  }
}

async function unlinkEpicFromIntent(intentId, epicKey) {
  const key = String(epicKey || "").trim().toUpperCase();
  const target = store.state.intents.find((i) => i.id === intentId);
  if (!target) return;
  const nextEpics = normalizeEpicsList(target.epics).filter((e) => e.key !== key);
  await patchIntentItem(target, { epics: nextEpics });
  renderIntentList();
  if (ui.selectedId === intentId) {
    renderInspectorEpics(target);
  }
}

function parseEpicSpanInput(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { start: "", end: "" };
  const rangeParts = trimmed.split(/\s*(?:→|->|\s+-\s+|\s+to\s+)\s*/i).filter(Boolean);
  if (rangeParts.length >= 2) {
    const s = normalizeSpanInput(rangeParts[0]);
    const e = normalizeSpanInput(rangeParts[1], s);
    return { start: s, end: e };
  }
  const single = normalizeSpanInput(trimmed);
  return { start: single, end: single };
}

function formatEpicSpanInputValue(ep) {
  if (!ep?.start && !ep?.end) return "";
  if (ep.start && ep.end && ep.start !== ep.end) return `${ep.start} - ${ep.end}`;
  return ep.start || ep.end || "";
}

function updateEpicSpanOnIntent(intentId, epicKey, rawSpan) {
  const intent = store.state.intents.find((i) => i.id === intentId);
  if (!intent) return;
  const key = String(epicKey || "").trim().toUpperCase();
  const list = normalizeEpicsList(intent.epics);
  const ep = list.find((e) => e.key === key);
  if (!ep) return;
  const { start, end } = parseEpicSpanInput(rawSpan);
  ep.start = start;
  ep.end = end;
  patchIntentItem(intent, { epics: list });
  if (ui.activeView === "roadmap") inspectorCallbacks.renderRoadmap?.();
}

function renderInspectorEpics(item) {
  const container = document.getElementById("field-epics-list");
  if (!container) return;
  const linked = normalizeEpicsList(item?.epics);
  if (!linked.length) {
    container.innerHTML = `<div class="docs-empty">No epics linked yet.</div>`;
    return;
  }

  const knownMap = new Map(getKnownEpicsFromJira().map((ep) => [ep.key.toUpperCase(), ep]));
  const issueMap = new Map(store.jiraState.issues.map((i) => [i.key.toUpperCase(), i]));
  const baseUrl = store.jiraState.config?.baseUrl || "";

  container.innerHTML = "";
  linked.forEach((ep) => {
    const live = issueMap.get(ep.key);
    const known = knownMap.get(ep.key);
    const summary = live?.summary || known?.summary || ep.summary || ep.key;
    const status = live?.status || known?.status || "";
    const cat = (live?.statusCategory || "").toLowerCase();
    const url = live?.url || getIssueBrowseUrl(baseUrl, ep.key);

    const row = document.createElement("div");
    row.className = "epic-chip-row";

    const keyHtml = url
      ? `<a class="epic-chip-key" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ep.key)}</a>`
      : `<span class="epic-chip-key">${escapeHtml(ep.key)}</span>`;

    const statusClass = cat === "done" || /done|closed/i.test(status)
      ? "is-done"
      : cat === "inprogress" || /progress|active/i.test(status)
        ? "is-inprogress"
        : "";

    const spanInputVal = formatEpicSpanInputValue(ep);
    row.innerHTML = `
      <div class="epic-chip-main">
        ${keyHtml}
        <span class="epic-chip-summary" title="${escapeHtml(summary)}">${escapeHtml(summary)}</span>
        ${status ? `<span class="epic-status-pill ${statusClass}">${escapeHtml(status)}</span>` : ""}
      </div>
      <div class="epic-chip-meta">
        <input type="text" class="epic-pi-input" value="${escapeHtml(spanInputVal)}" placeholder="+ PI" title="Local PI or span override (e.g. 27.1 or 27.1 - 27.2)" aria-label="PI or span for ${escapeHtml(ep.key)}" />
        <button type="button" class="epic-unlink-btn" title="Unlink epic from intent" aria-label="Unlink ${escapeHtml(ep.key)}">×</button>
      </div>
    `;

    const piInput = row.querySelector(".epic-pi-input");
    piInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        piInput.blur();
      }
    });
    piInput?.addEventListener("blur", () => {
      updateEpicSpanOnIntent(item.id, ep.key, piInput.value);
      const updated = normalizeEpicsList(item.epics).find((e) => e.key === ep.key);
      if (updated) piInput.value = formatEpicSpanInputValue(updated);
    });

    row.querySelector(".epic-unlink-btn")?.addEventListener("click", () => {
      unlinkEpicFromIntent(item.id, ep.key);
    });

    container.appendChild(row);
  });
}

function renderAssignEpicList(query = "") {
  const listEl = document.getElementById("epic-assign-list");
  if (!listEl) return;
  const currentIntent = store.state.intents.find((i) => i.id === ui.selectedId);
  const alreadyLinked = new Set(normalizeEpicsList(currentIntent?.epics).map((e) => e.key));
  const ownerMap = getEpicOwnerMap();
  const q = query.trim().toLowerCase();

  const candidates = getKnownEpicsFromJira()
    .filter((ep) => !alreadyLinked.has(ep.key.toUpperCase()))
    .filter((ep) => !q || `${ep.key} ${ep.summary}`.toLowerCase().includes(q));

  if (!candidates.length) {
    listEl.innerHTML = `<div class="docs-empty">No matching epics available.</div>`;
    return;
  }

  listEl.innerHTML = "";
  candidates.forEach((ep) => {
    const owner = ownerMap.get(ep.key.toUpperCase());
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "epic-assign-option";
    btn.innerHTML = `
      <span class="epic-assign-option-main">
        <span class="epic-chip-key">${escapeHtml(ep.key)}</span>
        <span class="epic-assign-option-summary">${escapeHtml(ep.summary)}</span>
      </span>
      ${owner ? `<span class="epic-assign-owner" title="Will move from ${escapeHtml(owner.title)}">in: ${escapeHtml(owner.title)}</span>` : ""}
    `;
    btn.addEventListener("click", () => {
      if (!ui.selectedId) return;
      assignEpicToIntent(ui.selectedId, ep);
      document.getElementById("epic-assign-popover")?.classList.add("hidden");
    });
    listEl.appendChild(btn);
  });
}

function normalizeDocsForSave(docs) {
  return (docs || [])
    .map((d) => ({
      id: d.id,
      name: (d.name || "").trim(),
      url: (d.url || "").trim(),
    }))
    .filter((d) => d.name || d.url);
}

function isInspectorDirty() {
  const item = store.state.intents.find((i) => i.id === ui.selectedId);
  if (!item) return false;

  if (els.fieldTitle.value.trim() !== (item.title || "")) return true;
  if (els.fieldStart.value.trim() !== (item.start || "")) return true;
  if (els.fieldEnd.value.trim() !== (item.end || "")) return true;
  if (els.fieldSdlcStage && els.fieldSdlcStage.value !== (item.sdlcStage || "")) return true;
  if (els.fieldStatus.value !== (item.status || "not-started")) return true;
  if (els.fieldProduct && els.fieldProduct.value.trim() !== (item.product || "")) return true;
  if (els.fieldTeam.value.trim() !== (item.team || "")) return true;
  if (els.fieldEngLead.value.trim() !== (item.engLead || "")) return true;
  if (els.fieldWhy.value.trim() !== (item.why || "")) return true;
  if (els.fieldScope && sanitizeTodoHtml(els.fieldScope.innerHTML) !== sanitizeTodoHtml(item.scope || "")) return true;
  if (els.fieldWaiting.value.trim() !== (item.waitingOn || "")) return true;

  const currentDocs = normalizeDocsForSave(ui.draftDocs);
  const savedDocs = normalizeDocsForSave(item.docs);
  return JSON.stringify(currentDocs) !== JSON.stringify(savedDocs);
}

function scheduleIntentSave(immediate = false) {
  if (ui.saveTimer) {
    clearTimeout(ui.saveTimer);
    ui.saveTimer = null;
  }
  if (immediate) {
    if (isInspectorDirty() && els.fieldId?.value) {
      dirtyIntentIds.add(els.fieldId.value);
      saveInspectorForm();
    }
    return;
  }
  if (!isInspectorDirty()) return;
  if (els.fieldId?.value) dirtyIntentIds.add(els.fieldId.value);
  if (ui.saveFeedbackTimer) {
    clearTimeout(ui.saveFeedbackTimer);
    ui.saveFeedbackTimer = null;
  }
  els.saveFeedback.classList.add("is-saving");
  els.saveFeedback.textContent = "Saving...";
  ui.saveTimer = setTimeout(() => {
    ui.saveTimer = null;
    saveInspectorForm();
  }, 600);
}

export function flushPendingIntentSave() {
  if (ui.saveTimer) {
    clearTimeout(ui.saveTimer);
    ui.saveTimer = null;
  }
  if (els.fieldId?.value && dirtyIntentIds.has(els.fieldId.value)) {
    saveInspectorForm();
  }
}

function renderInspectorDocs(focusIndex = -1) {
  if (!ui.draftDocs.length) {
    els.fieldDocsList.innerHTML = `<div class="docs-empty">No docs linked yet.</div>`;
    return;
  }

  els.fieldDocsList.innerHTML = "";
  ui.draftDocs.forEach((doc, index) => {
    const row = document.createElement("div");

    if (!doc.editing) {
      row.className = "doc-row doc-row-view";
      const label = doc.name.trim() || doc.url.trim() || "Untitled Doc";
      const safeUrl = isSafeUrl(doc.url.trim()) ? doc.url.trim() : "";

      if (safeUrl) {
        const link = document.createElement("a");
        link.className = "doc-link";
        link.href = safeUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = label;
        link.title = safeUrl;
        row.appendChild(link);
      } else {
        const span = document.createElement("span");
        span.className = "doc-link-text";
        span.textContent = label;
        row.appendChild(span);
      }

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "doc-pill-btn";
      editBtn.textContent = "✎";
      editBtn.title = "Edit doc";
      editBtn.addEventListener("click", () => {
        doc.editing = true;
        renderInspectorDocs(index);
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "doc-pill-btn is-remove";
      removeBtn.textContent = "✕";
      removeBtn.title = "Remove doc";
      removeBtn.addEventListener("click", () => {
        ui.draftDocs.splice(index, 1);
        renderInspectorDocs();
        scheduleIntentSave(true);
      });

      row.appendChild(editBtn);
      row.appendChild(removeBtn);
      els.fieldDocsList.appendChild(row);
      return;
    }

    row.className = "doc-row";

    const inputs = document.createElement("div");
    inputs.className = "doc-inputs";

    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.placeholder = "https://... or PROJ-123";
    urlInput.value = doc.url;

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.placeholder = "Display name (e.g. PRD, Design Doc)";
    nameInput.value = doc.name;
    nameInput.addEventListener("input", () => {
      doc.name = nameInput.value;
    });

    const applyNormalizedDocUrl = () => {
      const normalized = normalizeDocUrlEntry(urlInput.value);
      if (normalized !== urlInput.value) {
        urlInput.value = normalized;
      }
      doc.url = normalized;
      if (!doc.name.trim()) {
        const inferred = inferDocNameFromUrl(normalized);
        if (inferred) {
          doc.name = inferred;
          nameInput.value = inferred;
        }
      }
    };

    urlInput.addEventListener("input", () => {
      doc.url = urlInput.value;
      if (!doc.name.trim()) {
        const inferred = inferDocNameFromUrl(urlInput.value);
        if (inferred) {
          doc.name = inferred;
          nameInput.value = inferred;
        }
      }
    });
    urlInput.addEventListener("blur", applyNormalizedDocUrl);

    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "btn btn-xs btn-secondary";
    doneBtn.textContent = "Done";
    doneBtn.addEventListener("click", () => {
      applyNormalizedDocUrl();
      if (!doc.name.trim() && !doc.url.trim()) {
        ui.draftDocs.splice(index, 1);
      } else {
        doc.editing = false;
      }
      renderInspectorDocs();
      scheduleIntentSave(true);
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-xs btn-danger-ghost";
    removeBtn.textContent = "✕";
    removeBtn.title = "Remove doc";
    removeBtn.addEventListener("click", () => {
      ui.draftDocs.splice(index, 1);
      renderInspectorDocs();
      scheduleIntentSave(true);
    });

    inputs.appendChild(urlInput);
    inputs.appendChild(nameInput);
    row.appendChild(inputs);
    row.appendChild(doneBtn);
    row.appendChild(removeBtn);
    els.fieldDocsList.appendChild(row);

    if (index === focusIndex) {
      urlInput.focus();
    }
  });
}

function normalizeDocUrlEntry(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(trimmed)) {
    const browseUrl = getIssueBrowseUrl(store.jiraState.config?.baseUrl, trimmed.toUpperCase());
    if (browseUrl) return browseUrl;
  }
  return trimmed;
}

function inferDocNameFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    const path = u.pathname;
    if (host === "docs.google.com") {
      if (path.startsWith("/document/")) return "Google Doc";
      if (path.startsWith("/spreadsheets/")) return "Google Sheet";
      if (path.startsWith("/presentation/")) return "Google Slides";
      if (path.startsWith("/forms/")) return "Google Form";
    }
    if (host === "drive.google.com") return "Google Drive";
    if (host.includes("atlassian.net") && /\/browse\/([A-Z]+-\d+)/i.test(path)) {
      return path.match(/\/browse\/([A-Z]+-\d+)/i)[1].toUpperCase();
    }
    if (host === "github.com") {
      const gh = path.match(/^\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/);
      if (gh) return `${gh[1] === "pull" ? "PR" : "Issue"} #${gh[2]}`;
    }
    if (host.endsWith("figma.com")) return "Figma";
  } catch {
    // Ignore partial/invalid URLs while typing
  }
  return "";
}

function addDraftDoc() {
  ui.draftDocs.push({
    id: "doc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: "",
    url: "",
    editing: true,
  });
  renderInspectorDocs(ui.draftDocs.length - 1);
}

export async function startNewIntent() {
  flushPendingIntentSave();
  const defaultSpan = ui.horizonFilter === "all" ? "" : ui.horizonFilter.toUpperCase();
  const payload = {
    id: "int-" + Date.now().toString(36),
    title: "New PM Intent",
    start: defaultSpan,
    end: defaultSpan,
    sdlcStage: "ideation",
    status: "not-started",
    team: (store.profileState.team || "").trim(),
    engLead: "",
    why: "",
    scope: "",
    waitingOn: "",
    docs: [],
    epics: [],
  };
  const created = await createIntentItem(payload);
  if (!created) return;
  ui.selectedId = created.id;
  render();
  els.fieldTitle.focus();
  els.fieldTitle.select();
}

async function saveInspectorForm() {
  const id = els.fieldId.value;
  const item = store.state.intents.find((i) => i.id === id);
  if (!item) return;

  dirtyIntentIds.delete(id);
  const patchFields = {
    title: els.fieldTitle.value.trim() || "Untitled Intent",
    start: els.fieldStart.value.trim(),
    end: els.fieldEnd.value.trim(),
    ...(els.fieldSdlcStage ? { sdlcStage: els.fieldSdlcStage.value } : {}),
    status: els.fieldStatus.value,
    ...(els.fieldProduct ? { product: els.fieldProduct.value.trim() } : {}),
    team: els.fieldTeam.value.trim(),
    engLead: els.fieldEngLead.value.trim(),
    why: els.fieldWhy.value.trim(),
    ...(els.fieldScope ? { scope: sanitizeTodoHtml(els.fieldScope.innerHTML) } : {}),
    waitingOn: els.fieldWaiting.value.trim(),
    docs: ui.draftDocs
      .map((d) => ({
        id: d.id,
        name: d.name.trim(),
        url: d.url.trim(),
      }))
      .filter((d) => d.name || d.url),
  };

  const ok = await patchIntentItem(item, patchFields, () => renderInspector());
  renderIntentList();
  els.saveFeedback.classList.remove("is-saving");
  els.saveFeedback.textContent = ok ? "Saved ✓" : "Save failed";
  if (ui.saveFeedbackTimer) clearTimeout(ui.saveFeedbackTimer);
  ui.saveFeedbackTimer = setTimeout(() => {
    els.saveFeedback.textContent = "";
  }, ok ? 1800 : 3000);
}

function openDeleteIntentModal() {
  if (!ui.selectedId) return;
  const item = store.state.intents.find((i) => i.id === ui.selectedId);
  const modal = document.getElementById("delete-intent-modal");
  const msg = document.getElementById("delete-intent-modal-msg");
  if (!modal) {
    deleteSelectedIntent();
    return;
  }
  if (msg) {
    const label = (item?.title || "").trim() || "this intent";
    msg.textContent = `Delete "${label}"? This cannot be undone.`;
  }
  modal.classList.remove("hidden");
  document.getElementById("btn-keep-intent")?.focus();
}

function closeDeleteIntentModal() {
  document.getElementById("delete-intent-modal")?.classList.add("hidden");
}

async function deleteSelectedIntent() {
  if (!ui.selectedId) return;
  if (ui.saveTimer) {
    clearTimeout(ui.saveTimer);
    ui.saveTimer = null;
  }
  const doomedId = ui.selectedId;
  const ok = await deleteIntentItem(doomedId);
  if (!ok) return;
  dirtyIntentIds.delete(doomedId);
  ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
  closeDeleteIntentModal();
  render();
}

export function bindInspectorEvents() {
  document.getElementById("btn-add-doc").addEventListener("click", addDraftDoc);
  document.getElementById("btn-close-inspector").addEventListener("click", () => {
    ui.selectedId = null;
    render();
  });
  document.getElementById("btn-delete-intent").addEventListener("click", openDeleteIntentModal);
  document.getElementById("btn-keep-intent")?.addEventListener("click", closeDeleteIntentModal);
  document.getElementById("btn-close-delete-intent-modal")?.addEventListener("click", closeDeleteIntentModal);
  document.getElementById("btn-confirm-delete-intent")?.addEventListener("click", deleteSelectedIntent);
  document.getElementById("delete-intent-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "delete-intent-modal") closeDeleteIntentModal();
  });

  els.inspectorForm.addEventListener("input", () => {
    updateWhyCharCount();
    scheduleIntentSave(false);
  });
  if (els.fieldScope) {
    attachRichTextBehaviors(els.fieldScope, () => scheduleIntentSave(false));
  }
  [els.fieldStart, els.fieldEnd].forEach((input) => {
    input?.addEventListener("blur", () => {
      const refStart = input === els.fieldEnd ? els.fieldStart?.value || "" : "";
      const normalized = normalizeSpanInput(input.value, refStart);
      if (normalized !== input.value) {
        input.value = normalized;
        scheduleIntentSave(true);
      }
    });
  });
  els.inspectorForm.addEventListener("change", (e) => {
    if (e.target && e.target.tagName === "SELECT") {
      scheduleIntentSave(true);
    } else {
      scheduleIntentSave(false);
    }
  });
  els.inspectorForm.addEventListener("submit", (e) => {
    e.preventDefault();
    scheduleIntentSave(true);
  });

  document.getElementById("btn-assign-epic")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = document.getElementById("epic-assign-popover");
    const search = document.getElementById("epic-assign-search");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    pop.classList.toggle("hidden", !willOpen);
    if (willOpen) {
      if (search) search.value = "";
      renderAssignEpicList("");
      search?.focus();
    }
  });
  document.getElementById("epic-assign-search")?.addEventListener("input", (e) => {
    renderAssignEpicList(e.target.value);
  });
  document.getElementById("btn-new-intent-epic")?.addEventListener("click", () => {
    if (!ui.selectedId) return;
    inspectorCallbacks.openJiraCreateModal?.("Epic", { intentId: ui.selectedId });
  });
  document.getElementById("field-lineage-timeline")?.addEventListener("click", (e) => {
    handleLineageTimelineClick(e, inspectorCallbacks);
  });
  document.addEventListener("click", (e) => {
    const pop = document.getElementById("epic-assign-popover");
    if (!pop || pop.classList.contains("hidden")) return;
    if (!pop.contains(e.target) && e.target.id !== "btn-assign-epic") {
      pop.classList.add("hidden");
    }
  });
}
