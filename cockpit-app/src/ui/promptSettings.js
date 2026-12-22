/**
 * @fileoverview Settings → LLM Prompts tabbed editor.
 * Allows editing prompt titles and markdown templates stored in the `prompts`
 * singleton collection (`/api/collection/prompts`), with `{{placeholder}}`
 * insertion chips, strict dirty tracking, explicit Save, and Reset to default.
 *
 * Guidelines & Agent Considerations:
 * - Lives in `src/ui/`; may import from `../core/*`, never from `../planes/*`.
 * - Escape dynamic text with `escapeHtml()` before rendering HTML strings.
 * - Save strictly through `commandClient.patchSingleton("prompts", ...)`.
 */

import { commandClient } from "../core/commandClient.js";
import {
  DEFAULT_PROMPTS,
  getDefaultPrompt,
  isPromptCustomized,
  resolvePromptTemplate,
} from "../core/prompts.js";
import { store } from "../core/state.js";
import { escapeHtml } from "../core/utils.js";

let activePromptId = DEFAULT_PROMPTS[0].id;
/** @type {Map<string, { title: string, body: string }>} */
const drafts = new Map();
let eventsBound = false;
let isSaving = false;
let statusMessage = "";
let statusTone = "";

function getTemplates() {
  return store.promptsState?.templates && typeof store.promptsState.templates === "object"
    ? store.promptsState.templates
    : {};
}

function getCurrentDraft(id) {
  const existing = drafts.get(id);
  if (existing) return existing;
  const resolved = resolvePromptTemplate(id, getTemplates());
  return { title: resolved.title, body: resolved.body };
}

function isDraftDirty(id) {
  const draft = drafts.get(id);
  if (!draft) return false;
  const saved = resolvePromptTemplate(id, getTemplates());
  return draft.title.trim() !== saved.title || draft.body !== saved.body;
}

function setStatus(msg, tone = "") {
  statusMessage = msg;
  statusTone = tone;
  const el = document.getElementById("prompt-save-status");
  if (!el) return;
  el.textContent = msg;
  el.dataset.tone = tone;
}

function syncActionButtons(id) {
  const saveBtn = document.getElementById("btn-prompt-save");
  const resetBtn = document.getElementById("btn-prompt-reset");
  const dirty = isDraftDirty(id);
  const customized = isPromptCustomized(id, getTemplates());
  if (saveBtn) saveBtn.disabled = isSaving || !dirty;
  if (resetBtn) resetBtn.disabled = isSaving || (!customized && !dirty);
}

function syncSubTabState() {
  const templates = getTemplates();
  document.querySelectorAll("[data-prompt-tab]").forEach((btn) => {
    const id = btn.dataset.promptTab;
    const isActive = id === activePromptId;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
    const dirty = isDraftDirty(id);
    const customized = isPromptCustomized(id, templates);
    const dot = btn.querySelector(".prompt-subtab-dot");
    if (dot) {
      dot.classList.toggle("hidden", !dirty && !customized);
      dot.classList.toggle("dirty", dirty);
    }
    const label = btn.querySelector(".prompt-subtab-label");
    if (label) {
      const draft = getCurrentDraft(id);
      label.textContent = draft.title.trim() || getDefaultPrompt(id)?.title || id;
    }
  });
}

function insertAtCursor(textarea, token) {
  const start = typeof textarea.selectionStart === "number" ? textarea.selectionStart : textarea.value.length;
  const end = typeof textarea.selectionEnd === "number" ? textarea.selectionEnd : textarea.value.length;
  const nextValue = textarea.value.slice(0, start) + token + textarea.value.slice(end);
  textarea.value = nextValue;
  const nextPos = start + token.length;
  textarea.focus();
  textarea.setSelectionRange(nextPos, nextPos);
}

async function saveActivePrompt() {
  const id = activePromptId;
  if (isSaving || !isDraftDirty(id)) return;
  const def = getDefaultPrompt(id);
  if (!def) return;

  const draft = getCurrentDraft(id);
  const cleanTitle = draft.title.trim() || def.title;
  const cleanBody = draft.body;
  const nextTemplates = { ...getTemplates() };

  if (cleanTitle === def.title && cleanBody === def.body) {
    delete nextTemplates[id];
  } else {
    nextTemplates[id] = { title: cleanTitle, body: cleanBody };
  }

  isSaving = true;
  setStatus("Saving...");
  syncActionButtons(id);

  try {
    const updated = await commandClient.patchSingleton("prompts", {
      templates: nextTemplates,
      expectedUpdatedAt: typeof store.promptsState?.updatedAt === "string" ? store.promptsState.updatedAt : "",
    });
    store.promptsState = {
      updatedAt: typeof updated?.updatedAt === "string" ? updated.updatedAt : store.promptsState?.updatedAt || "",
      templates: nextTemplates,
    };
    drafts.delete(id);
    setStatus("Saved", "ok");
  } catch (err) {
    console.warn("Could not save prompt template:", err);
    setStatus("Could not save prompt.", "error");
  } finally {
    isSaving = false;
    renderPromptSettings();
  }
}

async function resetActivePrompt() {
  const id = activePromptId;
  if (isSaving) return;
  const def = getDefaultPrompt(id);
  if (!def) return;

  const templates = getTemplates();
  const hasSavedOverride = Boolean(templates[id]);

  drafts.delete(id);

  if (!hasSavedOverride) {
    setStatus("Reset to default", "ok");
    renderPromptSettings();
    return;
  }

  const nextTemplates = { ...templates };
  delete nextTemplates[id];

  isSaving = true;
  setStatus("Resetting...");
  syncActionButtons(id);

  try {
    const updated = await commandClient.patchSingleton("prompts", {
      templates: nextTemplates,
      expectedUpdatedAt: typeof store.promptsState?.updatedAt === "string" ? store.promptsState.updatedAt : "",
    });
    store.promptsState = {
      updatedAt: typeof updated?.updatedAt === "string" ? updated.updatedAt : store.promptsState?.updatedAt || "",
      templates: nextTemplates,
    };
    setStatus("Reset to default", "ok");
  } catch (err) {
    console.warn("Could not reset prompt template:", err);
    setStatus("Could not reset prompt.", "error");
  } finally {
    isSaving = false;
    renderPromptSettings();
  }
}

export function bindPromptSettingsEvents() {
  if (eventsBound) return;
  const panel = document.getElementById("settings-panel-prompts");
  if (!panel) return;
  eventsBound = true;

  panel.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-prompt-tab]");
    if (tabBtn) {
      const nextId = tabBtn.dataset.promptTab;
      if (nextId && nextId !== activePromptId && getDefaultPrompt(nextId)) {
        activePromptId = nextId;
        statusMessage = isDraftDirty(nextId) ? "Unsaved changes" : "";
        statusTone = isDraftDirty(nextId) ? "warn" : "";
        renderPromptSettings();
      }
      return;
    }

    const chipBtn = e.target.closest("[data-prompt-placeholder]");
    if (chipBtn) {
      const textarea = document.getElementById("prompt-body-input");
      if (textarea) {
        insertAtCursor(textarea, `{{${chipBtn.dataset.promptPlaceholder}}}`);
        const current = getCurrentDraft(activePromptId);
        drafts.set(activePromptId, { ...current, body: textarea.value });
        const dirty = isDraftDirty(activePromptId);
        setStatus(dirty ? "Unsaved changes" : "", dirty ? "warn" : "");
        syncActionButtons(activePromptId);
        syncSubTabState();
      }
      return;
    }

    if (e.target.closest("#btn-prompt-save")) {
      saveActivePrompt();
      return;
    }

    if (e.target.closest("#btn-prompt-reset")) {
      resetActivePrompt();
    }
  });

  panel.addEventListener("input", (e) => {
    if (e.target.id === "prompt-title-input") {
      const current = getCurrentDraft(activePromptId);
      drafts.set(activePromptId, { ...current, title: e.target.value });
      const dirty = isDraftDirty(activePromptId);
      setStatus(dirty ? "Unsaved changes" : "", dirty ? "warn" : "");
      syncActionButtons(activePromptId);
      syncSubTabState();
      return;
    }
    if (e.target.id === "prompt-body-input") {
      const current = getCurrentDraft(activePromptId);
      drafts.set(activePromptId, { ...current, body: e.target.value });
      const dirty = isDraftDirty(activePromptId);
      setStatus(dirty ? "Unsaved changes" : "", dirty ? "warn" : "");
      syncActionButtons(activePromptId);
      syncSubTabState();
    }
  });
}

export function renderPromptSettings() {
  const container = document.getElementById("settings-prompts-root");
  if (!container) return;

  const def = getDefaultPrompt(activePromptId) || DEFAULT_PROMPTS[0];
  activePromptId = def.id;
  const templates = getTemplates();
  const draft = getCurrentDraft(def.id);
  const dirty = isDraftDirty(def.id);
  const customized = isPromptCustomized(def.id, templates);

  const tabsHtml = DEFAULT_PROMPTS.map((p) => {
    const pDraft = getCurrentDraft(p.id);
    const pDirty = isDraftDirty(p.id);
    const pCustomized = isPromptCustomized(p.id, templates);
    const isActive = p.id === def.id;
    const dotClass = !pDirty && !pCustomized ? "prompt-subtab-dot hidden" : pDirty ? "prompt-subtab-dot dirty" : "prompt-subtab-dot";
    return `
      <button
        type="button"
        class="prompt-subtab${isActive ? " active" : ""}"
        role="tab"
        aria-selected="${isActive ? "true" : "false"}"
        data-prompt-tab="${escapeHtml(p.id)}"
      >
        <span class="prompt-subtab-label">${escapeHtml(pDraft.title.trim() || p.title)}</span>
        <span class="${dotClass}" aria-hidden="true"></span>
      </button>
    `;
  }).join("");

  const placeholdersHtml = def.placeholders
    .map(
      (ph) => `
      <button
        type="button"
        class="prompt-placeholder-chip"
        data-prompt-placeholder="${escapeHtml(ph.key)}"
        title="Insert {{${escapeHtml(ph.key)}}} — ${escapeHtml(ph.description)}"
      >
        <code>{{${escapeHtml(ph.key)}}}</code>
        <span>${escapeHtml(ph.description)}</span>
      </button>
    `
    )
    .join("");

  container.innerHTML = `
    <div class="prompt-subtabs" role="tablist" aria-label="LLM Prompt Templates">
      ${tabsHtml}
    </div>
    <div class="prompt-editor-body">
      <div class="form-group">
        <label class="form-label" for="prompt-title-input">Prompt Title</label>
        <input
          type="text"
          id="prompt-title-input"
          class="form-input"
          value="${escapeHtml(draft.title)}"
          placeholder="${escapeHtml(def.title)}"
        />
      </div>
      <div class="form-group">
        <label class="form-label" for="prompt-body-input">Markdown Template</label>
        <textarea
          id="prompt-body-input"
          class="form-textarea prompt-markdown-textarea"
          rows="14"
          spellcheck="false"
        >${escapeHtml(draft.body)}</textarea>
      </div>
      <div class="prompt-placeholders-section">
        <div class="prompt-placeholders-label">Available Placeholders (click to insert)</div>
        <div class="prompt-placeholders-list">${placeholdersHtml}</div>
      </div>
      <div class="settings-actions-row prompt-actions-row">
        <div class="settings-inline-btns">
          <button type="button" class="btn btn-sm btn-primary" id="btn-prompt-save"${isSaving || !dirty ? " disabled" : ""}>Save Prompt</button>
          <button type="button" class="btn btn-sm btn-ghost" id="btn-prompt-reset"${isSaving || (!customized && !dirty) ? " disabled" : ""}>Reset to default</button>
        </div>
        <span class="settings-status-text" id="prompt-save-status" data-tone="${escapeHtml(statusTone)}">${escapeHtml(statusMessage)}</span>
      </div>
    </div>
  `;
}
