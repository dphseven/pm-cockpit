/**
 * @fileoverview Ideas plane (`ideas` collection): lightweight holding pen for bets and
 * candidate solutions, linked to Problems & Opportunities and promotable to Intents.
 *
 * Guidelines & Agent Considerations:
 * - Never import from other `planes/` or `integrations/`. May import from `../core/*` and shared `../ui/lineageTimeline.js`.
 * - Always escape dynamic text with `escapeHtml()` when building HTML strings.
 */

import { commandClient } from "../core/commandClient.js";
import { resolveUpstreamLineage } from "../core/lineage.js";
import { store, ui, els } from "../core/state.js";
import { escapeHtml, copyTextWithFeedback } from "../core/utils.js";
import { sanitizeTodoHtml, stripHtml, plainTextToHtml, attachRichTextBehaviors } from "../core/richText.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";
import { renderLineageTimelineHtml, handleLineageTimelineClick } from "../ui/lineageTimeline.js";

export const IDEA_STATUSES = ["New", "Exploring", "Ready", "Promoted", "Archived"];

let ideasHooks = {};
let ideaSaveTimer = null;
let ideaSaveFeedbackTimer = null;
let pendingIdeaSaveId = null;

export function registerIdeasHooks(hooks) {
  ideasHooks = hooks || {};
}

export function searchLinkableProblems(problems, query = "", linkedIds = []) {
  const linked = new Set((linkedIds || []).map((id) => String(id)));
  const q = String(query || "").trim().toLowerCase();
  const list = (Array.isArray(problems) ? problems : []).filter(
    (p) => p && p.id && !linked.has(String(p.id))
  );
  const filtered = q
    ? list.filter((p) => {
        const hay = [p.title, p.type, p.status, ...(p.tags || [])]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
    : list;
  return filtered.slice(0, 8);
}

function readRichDescValue(el) {
  if (!el) return "";
  const clean = sanitizeTodoHtml(el.innerHTML);
  return stripHtml(clean).trim() || clean.includes("<img") ? clean : "";
}

export function flushPendingIdeaSave() {
  if (!ideaSaveTimer) return;
  clearTimeout(ideaSaveTimer);
  ideaSaveTimer = null;
  const id = pendingIdeaSaveId;
  pendingIdeaSaveId = null;
  if (!id) return;
  const idea = (store.ideasState?.ideas || []).find((i) => i.id === id);
  if (!idea) return;
  const titleEl = document.getElementById("idea-detail-title");
  const descEl = document.getElementById("idea-detail-desc");
  const patchFields = {};
  if (titleEl) {
    const nextTitle = titleEl.value.trim();
    if (nextTitle) patchFields.title = nextTitle;
  }
  if (descEl) {
    patchFields.description = readRichDescValue(descEl);
  }
  if (Object.keys(patchFields).length > 0) {
    patchIdeaWithRollback(idea, patchFields);
  }
}

export function normalizeIdeaItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    id: String(safe.id || `idea-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    title: String(safe.title || "").trim() || "Untitled Idea",
    description: String(safe.description || "").trim(),
    status: IDEA_STATUSES.includes(safe.status) ? safe.status : "New",
    problemIds: Array.isArray(safe.problemIds)
      ? Array.from(new Set(safe.problemIds.map((id) => String(id || "").trim()).filter(Boolean)))
      : [],
    tags: Array.isArray(safe.tags)
      ? safe.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [],
    promotedIntentId: safe.promotedIntentId ? String(safe.promotedIntentId) : "",
    promotedAt: typeof safe.promotedAt === "string" ? safe.promotedAt : "",
    createdAt: safe.createdAt || new Date().toISOString(),
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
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
    const parsed = await commandClient.getCollection("ideas");
    if (Array.isArray(parsed)) {
      return normalizeIdeasState(parsed);
    }
  } catch (err) {
    console.warn("Could not load ideas collection, starting empty.", err);
  }
  return { ideas: [] };
}

async function patchIdeaWithRollback(idea, patchFields, onRollback) {
  const snapshot = { ...idea };
  const expectedUpdatedAt = typeof idea.updatedAt === "string" ? idea.updatedAt : "";
  Object.assign(idea, patchFields);
  try {
    const updated = await commandClient.patchItem("ideas", idea.id, {
      ...patchFields,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      idea.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    Object.assign(idea, snapshot);
    onRollback?.();
    renderIdeas();
    return false;
  }
}

export async function addIdea(title, description = "", problemId = "") {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return null;
  const payload = {
    id: `idea-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title: cleanTitle,
    description: String(description || "").trim(),
    status: "New",
    problemIds: problemId ? [String(problemId)] : [],
    tags: [],
    promotedIntentId: "",
  };
  try {
    const created = normalizeIdeaItem(await commandClient.createItem("ideas", payload));
    store.ideasState.ideas.unshift(created);
    ui.selectedIdeaId = created.id;
    renderIdeas();
    return created;
  } catch (err) {
    console.warn("Could not create idea:", err);
    return null;
  }
}

function syncIdeasStatusFilterButtons() {
  const current = ui.ideasStatusFilter || "all";
  document.querySelectorAll("#ideas-status-filters .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset?.ideaStatusFilter === current);
  });
}

function clearActiveSearch() {
  ui.searchQuery = "";
  const searchEl = els.searchInput || document.getElementById("intent-search");
  if (searchEl) searchEl.value = "";
}

function resetIdeasStatusFilter() {
  ui.ideasStatusFilter = "all";
  syncIdeasStatusFilterButtons();
}

export function syncIdeasHistoryToggle() {
  const btn = document.getElementById("btn-toggle-show-promoted");
  if (!btn) return;
  const promotedCount = (store.ideasState?.ideas || []).filter(
    (idea) => idea && idea.status === "Promoted"
  ).length;
  const active = Boolean(ui.ideasShowPromoted);
  btn.textContent = `Show Promoted (${promotedCount})`;
  btn.classList.toggle("active", active);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
}

export async function startIdeaFromProblem(problem) {
  if (!problem || !problem.id) return null;
  flushPendingIdeaSave();
  clearActiveSearch();
  resetIdeasStatusFilter();
  const seedTitle = problem.title ? `Idea: ${problem.title}` : "Untitled Idea";
  const idea = await addIdea(seedTitle, "", problem.id);
  const titleEl = document.getElementById("idea-detail-title");
  if (titleEl) {
    titleEl.focus();
    titleEl.select?.();
  }
  return idea;
}

export function openIdeaById(ideaId) {
  if (!ideaId) return;
  flushPendingIdeaSave();
  clearActiveSearch();
  const target = (store.ideasState?.ideas || []).find((i) => i && i.id === ideaId);
  if (target?.status === "Promoted") {
    ui.ideasStatusFilter = "all";
    ui.ideasShowPromoted = true;
  } else if (target?.status === "Archived") {
    ui.ideasStatusFilter = "Archived";
  } else {
    ui.ideasStatusFilter = "all";
  }
  syncIdeasStatusFilterButtons();
  ui.selectedIdeaId = ideaId;
  renderIdeas();
}

export async function promoteIdeaToIntent(ideaId) {
  const ideas = store.ideasState?.ideas || [];
  const ideaIdx = ideas.findIndex((i) => i && i.id === ideaId);
  if (ideaIdx < 0) return null;
  const idea = ideas[ideaIdx];

  let resolvedTitle = String(idea.title || "").trim() || "Untitled Intent";
  let resolvedDesc = String(idea.description || "").trim();

  if (pendingIdeaSaveId && pendingIdeaSaveId !== ideaId) {
    flushPendingIdeaSave();
  } else if (pendingIdeaSaveId === ideaId) {
    if (ideaSaveTimer) {
      clearTimeout(ideaSaveTimer);
      ideaSaveTimer = null;
    }
    pendingIdeaSaveId = null;
    const titleEl = document.getElementById("idea-detail-title");
    const descEl = document.getElementById("idea-detail-desc");
    const editedTitle = titleEl?.value?.trim();
    if (editedTitle) resolvedTitle = editedTitle;
    if (descEl) resolvedDesc = readRichDescValue(descEl);
  }

  const expectedProblemUpdatedAt = {};
  const problems = store.problemsState?.problems || [];
  for (const pid of idea.problemIds || []) {
    const prob = problems.find((p) => p && p.id === pid);
    if (prob) {
      expectedProblemUpdatedAt[pid] = typeof prob.updatedAt === "string" ? prob.updatedAt : "";
    }
  }

  const saveStateEl = document.getElementById("idea-detail-save-state");
  try {
    const result = await commandClient.promoteIdea({
      ideaId: idea.id,
      expectedIdeaUpdatedAt: typeof idea.updatedAt === "string" ? idea.updatedAt : "",
      expectedProblemUpdatedAt,
      intent: {
        title: resolvedTitle,
        why: resolvedDesc,
        team: store.profileState?.team || "",
        status: "not-started",
      },
    });
    if (!result || typeof result !== "object") return null;

    if (result.idea && typeof result.idea === "object") {
      ideas[ideaIdx] = normalizeIdeaItem(result.idea);
    }
    if (result.intent && typeof result.intent === "object") {
      if (!store.state) store.state = { operatingFocus: "", intents: [] };
      if (!Array.isArray(store.state.intents)) store.state.intents = [];
      if (!store.state.intents.some((it) => it && it.id === result.intent.id)) {
        store.state.intents.unshift(result.intent);
      }
    }
    if (Array.isArray(result.updatedProblems) && Array.isArray(store.problemsState?.problems)) {
      for (const updatedProb of result.updatedProblems) {
        if (!updatedProb || !updatedProb.id) continue;
        const pIdx = store.problemsState.problems.findIndex((p) => p && p.id === updatedProb.id);
        if (pIdx >= 0) {
          store.problemsState.problems[pIdx] = {
            ...store.problemsState.problems[pIdx],
            ...updatedProb,
          };
        }
      }
    }

    if (saveStateEl) saveStateEl.textContent = "";
    ideasHooks.onIdeaPromoted?.(result);
    renderIdeas();
    return result;
  } catch (err) {
    if (saveStateEl) {
      saveStateEl.textContent =
        err?.code === "ALREADY_PROMOTED"
          ? "Already promoted"
          : err?.status === 409
            ? "Conflict — refresh and retry"
            : "Promote failed";
    }
    console.warn("Could not promote idea:", err);
    return null;
  }
}

export function getFilteredIdeas() {
  const statusFilter = ui.ideasStatusFilter || "all";
  const query = (ui.searchQuery || "").trim().toLowerCase();
  const showPromoted = Boolean(ui.ideasShowPromoted);
  const problemTitleMap = new Map(
    (store.problemsState?.problems || []).map((p) => [p.id, p.title || p.id])
  );

  return (store.ideasState?.ideas || []).filter((idea) => {
    if (statusFilter !== "all") {
      if (idea.status !== statusFilter) return false;
    } else if (!query) {
      if (idea.status === "Archived" || idea.status === "Killed") return false;
      if (idea.status === "Promoted" && !showPromoted) return false;
    }
    if (query) {
      const problemTitles = (idea.problemIds || []).map((pid) => problemTitleMap.get(pid) || pid);
      const hay = [idea.title, stripHtml(idea.description || ""), ...(idea.tags || []), ...problemTitles]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function buildGeminiIdeasPrompt(ideas, context = {}) {
  const list = Array.isArray(ideas) ? ideas : [];
  const problems = Array.isArray(context.problems) ? context.problems : [];
  const discoveryEntries = Array.isArray(context.discoveryEntries) ? context.discoveryEntries : [];

  const problemById = new Map(problems.map((p) => [p.id, p]));
  const discoveryById = new Map(discoveryEntries.map((d) => [d.id, d]));

  const activeFilters = [];
  if (context.statusFilter && context.statusFilter !== "all") {
    activeFilters.push(`Status: ${context.statusFilter}`);
  }
  if (context.search) activeFilters.push(`Search: "${context.search}"`);
  const filterLine = activeFilters.length ? activeFilters.join(" | ") : "All Ideas";

  const referencedProblemIds = [];
  const seenProblemIds = new Set();
  for (const idea of list) {
    for (const pid of idea.problemIds || []) {
      if (pid && !seenProblemIds.has(pid)) {
        seenProblemIds.add(pid);
        referencedProblemIds.push(pid);
      }
    }
  }

  const ideasBlock = list.length
    ? list
        .map((idea, idx) => {
          const linkedNames = (idea.problemIds || []).map(
            (pid) => problemById.get(pid)?.title || pid
          );
          const tags = (idea.tags || []).map((t) => `#${t}`).join(", ");
          return [
            `${idx + 1}. **${idea.title}** [${idea.status}]`,
            `   - Rationale: ${stripHtml(idea.description || "").trim() || "(none)"}`,
            `   - Linked Problems/Opportunities: ${linkedNames.length ? linkedNames.join(", ") : "None"}`,
            ...(tags ? [`   - Tags: ${tags}`] : []),
          ].join("\n");
        })
        .join("\n\n")
    : "(No matching ideas currently visible.)";

  const problemsBlock = referencedProblemIds.length
    ? referencedProblemIds
        .map((pid) => {
          const p = problemById.get(pid);
          if (!p) return `- ${pid} (not found in local Problems & Opportunities)`;
          const evidenceLines = (p.linkedDiscovery || []).map((link) => {
            const d = discoveryById.get(link.discoveryId);
            const label = d ? `${d.title} (${d.date}, ${d.persona})` : link.discoveryId;
            const takeaway = d?.summary ? ` — ${d.summary}` : "";
            const note = link.note ? ` [Note: ${link.note}]` : "";
            return `     * [${link.relation || "supports"}] ${label}${takeaway}${note}`;
          });
          return [
            `- **${p.title}** (${p.type || "Problem"} · ${p.status || "New"} · ${p.origin || "Customer Discovery"})`,
            `  - Summary: ${p.summary || "(none)"}`,
            ...(evidenceLines.length ? ["  - Linked Discovery Evidence:", ...evidenceLines] : []),
          ].join("\n");
        })
        .join("\n\n")
    : "(No Problems or Opportunities linked to the visible ideas.)";

  return [
    "You are my Product Strategy & Discovery partner.",
    `Active View Filters: ${filterLine}`,
    "",
    `## Candidate Ideas (${list.length})`,
    ideasBlock,
    "",
    `## Linked Problems & Opportunities (${referencedProblemIds.length})`,
    problemsBlock,
    "",
    "Please analyze these candidate ideas against the linked problem(s) and discovery evidence:",
    "1. Evaluate problem–solution fit and compare which idea(s) best address the root cause",
    "2. Identify key assumptions, risks, and open questions to validate",
    "3. Recommend an MVP slice or next concrete steps to move the strongest bet forward",
  ].join("\n");
}

export function renderIdeas() {
  syncIdeasStatusFilterButtons();
  syncIdeasHistoryToggle();
  const listEl = document.getElementById("ideas-list");
  if (!listEl) return;

  const problemTitleMap = new Map(
    (store.problemsState?.problems || []).map((p) => [p.id, p.title || p.id])
  );
  const items = getFilteredIdeas();

  if (!items.length) {
    ui.selectedIdeaId = null;
    listEl.innerHTML = `
      <div class="inspector-empty">
        <div class="empty-icon">✧</div>
        <p><strong>No ideas match your filters</strong></p>
        <p class="muted">Capture a candidate solution or bet above to link it to Problems and promote to Intent.</p>
      </div>`;
    renderIdeaDetail();
    return;
  }

  if (!items.some((i) => i.id === ui.selectedIdeaId)) {
    ui.selectedIdeaId = items[0].id;
  }

  listEl.innerHTML = items
    .map((idea) => {
      const isSelected = idea.id === ui.selectedIdeaId;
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
        ? `<button type="button" class="idea-promoted-badge" data-open-intent-id="${escapeHtml(idea.promotedIntentId)}" title="Open promoted Intent">→ Promoted to Intent</button>`
        : `<button type="button" class="btn btn-xs btn-secondary" data-idea-promote="${escapeHtml(idea.id)}">Promote to Intent</button>`;

      return `
        <article class="idea-card${isSelected ? " selected" : ""}" data-idea-id="${escapeHtml(idea.id)}">
          <div class="idea-card-header">
            <div class="idea-card-main">
              <h3 class="idea-card-title">${escapeHtml(idea.title)}</h3>
              ${idea.description ? `<div class="idea-card-desc">${sanitizeTodoHtml(plainTextToHtml(idea.description))}</div>` : ""}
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

  renderIdeaDetail();
}

function renderIdeaProblemSuggestions(idea, query = "") {
  const box = document.getElementById("idea-problem-suggestions");
  if (!box || !idea) return;
  const matches = searchLinkableProblems(
    store.problemsState?.problems || [],
    query,
    idea.problemIds || []
  );
  if (!matches.length) {
    const allCount = (store.problemsState?.problems || []).length;
    box.innerHTML = `<div class="idea-problem-suggestion-empty">${
      allCount === 0
        ? "No Problems or Opportunities yet."
        : "No matching unlinked Problems or Opportunities."
    }</div>`;
    return;
  }
  box.innerHTML = matches
    .map(
      (p) => `
      <button type="button" class="idea-problem-suggestion" data-link-problem="${escapeHtml(p.id)}" role="option">
        <span class="idea-problem-suggestion-title">❖ ${escapeHtml(p.title || "Untitled")}</span>
        <span class="idea-problem-suggestion-meta">${escapeHtml(p.type || "Problem")} · ${escapeHtml(p.status || "New")}</span>
      </button>`
    )
    .join("");
}

export function renderIdeaDetail() {
  const emptyEl = document.getElementById("ideas-detail-empty");
  const contentEl = document.getElementById("ideas-detail-content");
  if (!emptyEl || !contentEl) return;

  const idea = (store.ideasState?.ideas || []).find((i) => i.id === ui.selectedIdeaId) || null;
  const lineageEl = document.getElementById("idea-detail-lineage");
  if (!idea) {
    emptyEl.classList.remove("hidden");
    contentEl.classList.add("hidden");
    if (lineageEl) lineageEl.innerHTML = "";
    return;
  }

  emptyEl.classList.add("hidden");
  contentEl.classList.remove("hidden");

  const statusEl = document.getElementById("idea-detail-status");
  if (statusEl) statusEl.value = IDEA_STATUSES.includes(idea.status) ? idea.status : "New";

  const promoteWrap = document.getElementById("idea-detail-promote-wrap");
  if (promoteWrap) {
    promoteWrap.innerHTML = idea.promotedIntentId
      ? `<button type="button" class="idea-promoted-badge" data-open-intent-id="${escapeHtml(idea.promotedIntentId)}" title="Open promoted Intent">→ Promoted to Intent</button>`
      : `<button type="button" class="btn btn-xs btn-secondary" data-idea-promote="${escapeHtml(idea.id)}">Promote to Intent</button>`;
  }

  const isPromotedReadOnly = idea.status === "Promoted";
  const titleEl = document.getElementById("idea-detail-title");
  if (titleEl) {
    titleEl.readOnly = isPromotedReadOnly;
    if (document.activeElement !== titleEl) {
      titleEl.value = idea.title || "";
    }
  }
  const descEl = document.getElementById("idea-detail-desc");
  if (descEl) {
    descEl.contentEditable = isPromotedReadOnly ? "false" : "true";
    if (document.activeElement !== descEl) {
      descEl.innerHTML = sanitizeTodoHtml(plainTextToHtml(idea.description || ""));
    }
  }

  const problemTitleMap = new Map(
    (store.problemsState?.problems || []).map((p) => [p.id, p.title || p.id])
  );
  const problemsEl = document.getElementById("idea-detail-problems");
  if (problemsEl) {
    const pids = idea.problemIds || [];
    problemsEl.innerHTML = pids.length
      ? pids
          .map(
            (pid) => `
          <span class="idea-problem-chip">
            ❖ ${escapeHtml(problemTitleMap.get(pid) || pid)}
            <button type="button" class="idea-chip-remove" data-remove-problem="${escapeHtml(pid)}" title="Unlink problem" aria-label="Unlink problem">✕</button>
          </span>`
          )
          .join("")
      : `<span class="muted" style="font-size: 12px;">No linked problems yet.</span>`;
  }

  const tagsEl = document.getElementById("idea-detail-tags");
  if (tagsEl) {
    const tags = idea.tags || [];
    tagsEl.innerHTML = tags.length
      ? tags
          .map(
            (t) => `
          <span class="idea-tag-chip">
            #${escapeHtml(t)}
            <button type="button" class="idea-chip-remove" data-remove-tag="${escapeHtml(t)}" title="Remove tag" aria-label="Remove tag">✕</button>
          </span>`
          )
          .join("")
      : `<span class="muted" style="font-size: 12px;">No tags yet.</span>`;
  }

  if (lineageEl) {
    const lineage = resolveUpstreamLineage("idea", idea.id, {
      discoveryEntries: store.discoveryState?.entries || [],
      problems: store.problemsState?.problems || [],
      ideas: store.ideasState?.ideas || [],
      intents: store.state?.intents || [],
    });
    lineageEl.innerHTML = renderLineageTimelineHtml(lineage, { embedded: true });
  }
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

  document.getElementById("btn-toggle-show-promoted")?.addEventListener("click", () => {
    ui.ideasShowPromoted = !ui.ideasShowPromoted;
    renderIdeas();
  });

  document.getElementById("btn-copy-gemini-ideas")?.addEventListener("click", (e) => {
    flushPendingIdeaSave();
    const visibleIdeas = getFilteredIdeas();
    const prompt = buildGeminiIdeasPrompt(visibleIdeas, {
      problems: store.problemsState?.problems || [],
      discoveryEntries: store.discoveryState?.entries || [],
      statusFilter: ui.ideasStatusFilter || "all",
      search: ui.searchQuery || "",
    });
    copyTextWithFeedback(prompt, e.currentTarget);
  });

  listEl?.addEventListener("change", (e) => {
    const sel = e.target.closest("[data-idea-status]");
    if (!sel) return;
    const idea = (store.ideasState.ideas || []).find((i) => i.id === sel.dataset.ideaStatus);
    if (!idea) return;
    const nextStatus = IDEA_STATUSES.includes(sel.value) ? sel.value : "New";
    patchIdeaWithRollback(idea, { status: nextStatus }).then(() => renderIdeas());
  });

  listEl?.addEventListener("click", (e) => {
    const openIntentBtn = e.target.closest("[data-open-intent-id]");
    if (openIntentBtn) {
      ideasHooks.openIntentById?.(openIntentBtn.dataset.openIntentId);
      return;
    }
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
        onConfirm: async () => {
          if (pendingIdeaSaveId === id && ideaSaveTimer) {
            clearTimeout(ideaSaveTimer);
            ideaSaveTimer = null;
            pendingIdeaSaveId = null;
          }
          try {
            await commandClient.deleteItem("ideas", id);
            store.ideasState.ideas = (store.ideasState.ideas || []).filter((i) => i.id !== id);
            if (ui.selectedIdeaId === id) ui.selectedIdeaId = null;
            renderIdeas();
          } catch (err) {
            console.warn("Could not delete idea:", err);
          }
        },
      });
      return;
    }
    if (e.target.closest("[data-idea-status]")) return;
    const card = e.target.closest(".idea-card[data-idea-id]");
    if (card && card.dataset.ideaId !== ui.selectedIdeaId) {
      flushPendingIdeaSave();
      ui.selectedIdeaId = card.dataset.ideaId;
      renderIdeas();
    }
  });

  // Detail panel bindings
  const detailPanel = document.getElementById("ideas-detail-panel");
  const detailTitle = document.getElementById("idea-detail-title");
  const detailDesc = document.getElementById("idea-detail-desc");
  const detailStatus = document.getElementById("idea-detail-status");
  const saveStateEl = document.getElementById("idea-detail-save-state");
  const problemSearchEl = document.getElementById("idea-detail-problem-search");
  const problemSuggestionsEl = document.getElementById("idea-problem-suggestions");
  const tagForm = document.getElementById("idea-detail-tag-form");
  const tagInput = document.getElementById("idea-detail-tag-input");

  const showSavedFeedback = () => {
    if (!saveStateEl) return;
    saveStateEl.textContent = "Saved";
    if (ideaSaveFeedbackTimer) clearTimeout(ideaSaveFeedbackTimer);
    ideaSaveFeedbackTimer = setTimeout(() => {
      saveStateEl.textContent = "";
    }, 1500);
  };

  const scheduleDetailTextSave = () => {
    const idea = (store.ideasState.ideas || []).find((i) => i.id === ui.selectedIdeaId);
    if (!idea) return;
    pendingIdeaSaveId = idea.id;
    const nextTitle = detailTitle?.value.trim();
    if (nextTitle) idea.title = nextTitle;
    if (detailDesc) idea.description = readRichDescValue(detailDesc);

    // Update the left-hand card text in place without stealing focus
    const card = listEl?.querySelector(`.idea-card[data-idea-id="${CSS.escape(idea.id)}"]`);
    if (card) {
      const cardTitle = card.querySelector(".idea-card-title");
      if (cardTitle && nextTitle) cardTitle.textContent = nextTitle;
      let cardDesc = card.querySelector(".idea-card-desc");
      if (idea.description) {
        if (!cardDesc) {
          cardDesc = document.createElement("div");
          cardDesc.className = "idea-card-desc";
          card.querySelector(".idea-card-main")?.appendChild(cardDesc);
        }
        cardDesc.innerHTML = sanitizeTodoHtml(plainTextToHtml(idea.description));
      } else if (cardDesc) {
        cardDesc.remove();
      }
    }

    if (saveStateEl) saveStateEl.textContent = "Saving...";
    if (ideaSaveTimer) clearTimeout(ideaSaveTimer);
    ideaSaveTimer = setTimeout(async () => {
      ideaSaveTimer = null;
      pendingIdeaSaveId = null;
      const patchFields = {
        ...(nextTitle ? { title: nextTitle } : {}),
        ...(detailDesc ? { description: readRichDescValue(detailDesc) } : {}),
      };
      const ok = await patchIdeaWithRollback(idea, patchFields);
      if (ok) showSavedFeedback();
      else if (saveStateEl) saveStateEl.textContent = "Save failed";
    }, 400);
  };

  detailTitle?.addEventListener("input", scheduleDetailTextSave);
  if (detailDesc) {
    attachRichTextBehaviors(detailDesc, scheduleDetailTextSave);
  }
  detailTitle?.addEventListener("blur", () => {
    flushPendingIdeaSave();
    renderIdeas();
  });
  detailDesc?.addEventListener("blur", () => {
    flushPendingIdeaSave();
    renderIdeas();
  });

  detailStatus?.addEventListener("change", () => {
    const idea = (store.ideasState.ideas || []).find((i) => i.id === ui.selectedIdeaId);
    if (!idea) return;
    const nextStatus = IDEA_STATUSES.includes(detailStatus.value) ? detailStatus.value : "New";
    patchIdeaWithRollback(idea, { status: nextStatus }).then(() => renderIdeas());
  });

  const openProblemSuggestions = () => {
    const idea = (store.ideasState.ideas || []).find((i) => i.id === ui.selectedIdeaId);
    if (!idea || !problemSuggestionsEl) return;
    renderIdeaProblemSuggestions(idea, problemSearchEl?.value || "");
    problemSuggestionsEl.classList.remove("hidden");
  };

  problemSearchEl?.addEventListener("focus", openProblemSuggestions);
  problemSearchEl?.addEventListener("input", openProblemSuggestions);
  problemSearchEl?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      problemSuggestionsEl?.classList.add("hidden");
      return;
    }
    if (e.key === "Enter") {
      const firstOption = problemSuggestionsEl?.querySelector("[data-link-problem]");
      if (firstOption) {
        e.preventDefault();
        firstOption.click();
      }
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".idea-problem-picker")) {
      problemSuggestionsEl?.classList.add("hidden");
    }
  });

  detailPanel?.addEventListener("click", (e) => {
    const idea = (store.ideasState.ideas || []).find((i) => i.id === ui.selectedIdeaId);
    if (!idea) return;

    if (
      e.target.closest("#idea-detail-lineage") &&
      handleLineageTimelineClick(e, {
        openDiscoveryById: ideasHooks.openDiscoveryById,
        openProblemById: ideasHooks.openProblemById,
        openIdeaById,
        openIntentById: ideasHooks.openIntentById,
      })
    ) {
      return;
    }

    const openIntentBtn = e.target.closest("[data-open-intent-id]");
    if (openIntentBtn) {
      ideasHooks.openIntentById?.(openIntentBtn.dataset.openIntentId);
      return;
    }

    const promoteBtn = e.target.closest("[data-idea-promote]");
    if (promoteBtn) {
      promoteIdeaToIntent(promoteBtn.dataset.ideaPromote);
      return;
    }

    const linkBtn = e.target.closest("[data-link-problem]");
    if (linkBtn) {
      const pid = linkBtn.dataset.linkProblem;
      if (pid && !(idea.problemIds || []).includes(pid)) {
        const nextProblemIds = [...(idea.problemIds || []), pid];
        patchIdeaWithRollback(idea, { problemIds: nextProblemIds }).then(() => renderIdeas());
      }
      if (problemSearchEl) problemSearchEl.value = "";
      problemSuggestionsEl?.classList.add("hidden");
      return;
    }

    const removeProblemBtn = e.target.closest("[data-remove-problem]");
    if (removeProblemBtn) {
      const pid = removeProblemBtn.dataset.removeProblem;
      const nextProblemIds = (idea.problemIds || []).filter((id) => id !== pid);
      patchIdeaWithRollback(idea, { problemIds: nextProblemIds }).then(() => renderIdeas());
      return;
    }

    const removeTagBtn = e.target.closest("[data-remove-tag]");
    if (removeTagBtn) {
      const tag = removeTagBtn.dataset.removeTag;
      const nextTags = (idea.tags || []).filter((t) => t !== tag);
      patchIdeaWithRollback(idea, { tags: nextTags }).then(() => renderIdeas());
    }
  });

  tagForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const idea = (store.ideasState.ideas || []).find((i) => i.id === ui.selectedIdeaId);
    if (!idea || !tagInput) return;
    const rawTags = tagInput.value
      .split(",")
      .map((t) => t.trim().replace(/^#+/, ""))
      .filter(Boolean);
    if (!rawTags.length) return;
    const existingLower = new Set((idea.tags || []).map((t) => t.toLowerCase()));
    const added = [];
    for (const t of rawTags) {
      if (!existingLower.has(t.toLowerCase())) {
        existingLower.add(t.toLowerCase());
        added.push(t);
      }
    }
    if (added.length) {
      const nextTags = [...(idea.tags || []), ...added];
      patchIdeaWithRollback(idea, { tags: nextTags }).then(() => renderIdeas());
    }
    tagInput.value = "";
  });
}
