/**
 * @fileoverview Ideas plane (`ideas` collection): lightweight holding pen for bets and
 * candidate solutions, linked to Problems & Opportunities and promotable to Intents.
 *
 * Guidelines & Agent Considerations:
 * - Keep imports restricted to `../core/*` (never import from `ui/`, `integrations/`, or other `planes/`).
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 */

import { fetchCollection, saveCollection } from "../core/env.js";
import { store, ui, IDEAS_STORAGE_KEY } from "../core/state.js";
import { escapeHtml } from "../core/utils.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";

export const IDEA_STATUSES = ["New", "Exploring", "Ready", "Promoted", "Archived"];

let ideasHooks = {};

export function registerIdeasHooks(hooks) {
  ideasHooks = hooks || {};
}

export function normalizeIdeaItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    id: String(safe.id || `idea-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim() || "Untitled Idea",
    description: String(safe.description || "").trim(),
    status: IDEA_STATUSES.includes(safe.status) ? safe.status : "New",
    problemIds: Array.isArray(safe.problemIds)
      ? safe.problemIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [],
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [],
    promotedIntentId: safe.promotedIntentId ? String(safe.promotedIntentId) : "",
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: safe.updatedAt || new Date().toISOString(),
  };
}

export function normalizeIdeasState(raw) {
  if (Array.isArray(raw)) {
    return { ideas: raw.map(normalizeIdeaItem) };
  }
  const safe = raw && typeof raw === "object" ? raw : {};
  return {
    ideas: Array.isArray(safe.ideas) ? safe.ideas.map(normalizeIdeaItem) : [],
  };
}

export async function loadIdeas() {
  try {
    const parsed = await fetchCollection("ideas", IDEAS_STORAGE_KEY);
    if (parsed && (Array.isArray(parsed) || typeof parsed === "object")) {
      return normalizeIdeasState(parsed);
    }
  } catch (err) {
    console.warn("Could not load ideas collection, starting empty.", err);
  }
  return { ideas: [] };
}

export async function persistIdeas() {
  await saveCollection("ideas", store.ideasState.ideas, IDEAS_STORAGE_KEY);
}

export function addIdea(title, description = "", problemId = "") {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return null;
  const now = new Date().toISOString();
  const idea = normalizeIdeaItem({
    id: `idea-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title: cleanTitle,
    description: String(description || "").trim(),
    status: "New",
    problemIds: problemId ? [String(problemId)] : [],
    tags: [],
    promotedIntentId: "",
    createdAt: now,
    updatedAt: now,
  });
  store.ideasState.ideas.unshift(idea);
  persistIdeas();
  renderIdeas();
  return idea;
}

export function promoteIdeaToIntent(ideaId) {
  const idea = (store.ideasState.ideas || []).find((i) => i.id === ideaId);
  if (!idea) return;
  const newIntentId = ideasHooks.createIntentFromIdea?.(idea);
  if (newIntentId) {
    idea.status = "Promoted";
    idea.promotedIntentId = newIntentId;
    idea.updatedAt = new Date().toISOString();
    persistIdeas();
    renderIdeas();
  }
}

export function renderIdeas() {
  const listEl = document.getElementById("ideas-list");
  if (!listEl) return;

  const statusFilter = ui.ideasStatusFilter || "all";
  const query = (ui.searchQuery || "").toLowerCase();
  const problemTitleMap = new Map(
    (store.problemsState?.problems || []).map((p) => [p.id, p.title || p.id])
  );

  const items = (store.ideasState?.ideas || []).filter((idea) => {
    if (statusFilter !== "all" && idea.status !== statusFilter) return false;
    if (query) {
      const hay = [idea.title, idea.description, ...(idea.tags || [])].join(" ").toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!items.length) {
    listEl.innerHTML = `
      <div class="inspector-empty">
        <div class="empty-icon">✧</div>
        <p><strong>No ideas match your filters</strong></p>
        <p class="muted">Capture a candidate solution or bet above to link it to Problems and promote to Intent.</p>
      </div>`;
    return;
  }

  listEl.innerHTML = items
    .map((idea) => {
      const problemBadges = (idea.problemIds || [])
        .map((pid) => `<span class="idea-problem-chip">❖ ${escapeHtml(problemTitleMap.get(pid) || pid)}</span>`)
        .join("");
      const tagBadges = (idea.tags || [])
        .map((t) => `<span class="idea-tag-chip">#${escapeHtml(t)}</span>`)
        .join("");
      const statusOptions = IDEA_STATUSES.map(
        (st) => `<option value="${st}"${idea.status === st ? " selected" : ""}>${st}</option>`
      ).join("");
      const promoteBtn = idea.promotedIntentId
        ? `<span class="idea-promoted-badge">Promoted (${escapeHtml(idea.promotedIntentId)})</span>`
        : `<button type="button" class="btn btn-xs btn-secondary" data-idea-promote="${escapeHtml(idea.id)}">Promote to Intent</button>`;

      return `
        <article class="idea-card" data-idea-id="${escapeHtml(idea.id)}">
          <div class="idea-card-header">
            <div class="idea-card-main">
              <h3 class="idea-card-title">${escapeHtml(idea.title)}</h3>
              ${idea.description ? `<p class="idea-card-desc">${escapeHtml(idea.description)}</p>` : ""}
            </div>
            <div class="idea-card-actions">
              <select class="idea-status-select" data-idea-status="${escapeHtml(idea.id)}" aria-label="Idea status">${statusOptions}</select>
              ${promoteBtn}
              <button type="button" class="btn btn-xs btn-ghost" data-idea-delete="${escapeHtml(idea.id)}" title="Delete idea">✕</button>
            </div>
          </div>
          ${problemBadges || tagBadges ? `<div class="idea-card-meta">${problemBadges}${tagBadges}</div>` : ""}
        </article>`;
    })
    .join("");
}

export function bindIdeasEvents() {
  const form = document.getElementById("ideas-add-form");
  const titleInput = document.getElementById("ideas-new-title");
  const descInput = document.getElementById("ideas-new-desc");
  const filterBtns = document.querySelectorAll("#ideas-status-filters .seg-btn");
  const listEl = document.getElementById("ideas-list");

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!titleInput) return;
    const created = addIdea(titleInput.value, descInput?.value || "");
    if (created) {
      titleInput.value = "";
      if (descInput) descInput.value = "";
    }
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.ideasStatusFilter = btn.dataset.ideaStatusFilter || "all";
      filterBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderIdeas();
    });
  });

  listEl?.addEventListener("change", (e) => {
    const sel = e.target.closest("[data-idea-status]");
    if (!sel) return;
    const idea = (store.ideasState.ideas || []).find((i) => i.id === sel.dataset.ideaStatus);
    if (!idea) return;
    idea.status = IDEA_STATUSES.includes(sel.value) ? sel.value : "New";
    idea.updatedAt = new Date().toISOString();
    persistIdeas();
    renderIdeas();
  });

  listEl?.addEventListener("click", (e) => {
    const promoteBtn = e.target.closest("[data-idea-promote]");
    if (promoteBtn) {
      promoteIdeaToIntent(promoteBtn.dataset.ideaPromote);
      return;
    }
    const delBtn = e.target.closest("[data-idea-delete]");
    if (delBtn) {
      const id = delBtn.dataset.ideaDelete;
      const idea = (store.ideasState.ideas || []).find((i) => i.id === id);
      if (!idea) return;
      const label = (idea.title || "").trim() || "this idea";
      openConfirmDeleteModal({
        title: "Delete Idea",
        message: `Delete "${label}"? This cannot be undone.`,
        onConfirm: () => {
          store.ideasState.ideas = (store.ideasState.ideas || []).filter((i) => i.id !== id);
          persistIdeas();
          renderIdeas();
        },
      });
    }
  });
}
