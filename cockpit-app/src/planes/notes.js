/**
 * @fileoverview Notes & Meetings plane (`notes.json`): day-grouped meeting list,
 * semicolon bulk import, drag-to-reorder/reschedule, rich-text autosave, search
 * highlighting, and `@todo` tag extraction into To-Dos.
 *
 * Guidelines & Agent Considerations:
 * - Always call `flushPendingNoteSave()` before switching notes, rescheduling, or
 *   leaving the Notes view so debounced edits (450ms) are not lost.
 * - `unwrapNoteSearchHighlights()` strips `<mark class="search-highlight">` nodes before
 *   switching views or re-highlighting; do not persist highlight `<mark>` tags to `notes.json`.
 * - Media images are hydrated asynchronously via `hydrateEditorMedia()` after rendering HTML.
 */

import { commandClient } from "../core/commandClient.js";
import { store, ui, els } from "../core/state.js";
import { getLocalDateStr, escapeHtml } from "../core/utils.js";
import { hydrateEditorMedia, attachNoteImageResizeOverlay, closeMediaLightbox } from "../core/media.js";
import { sanitizeTodoHtml, stripHtml, attachRichTextBehaviors } from "../core/richText.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";
import { switchView } from "../ui/navigation.js";
import { createTodoItem } from "./todos.js";

/** @type {Set<string>} */
const dirtyNoteIds = new Set();

function noteToSlug(note) {
  const raw = String(note?.slug || note?.id || "").trim();
  const safe = raw.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "");
  return safe || `note-${Date.now().toString(36)}`;
}

const ORDER_STEP = 1000;
const ORDER_EPSILON = 1e-6;

function serializeNoteMarkdown(note) {
  const title = (note.title || "").trim() || "Untitled Note";
  const body = String(note.html || "").trim();
  const meta = {
    id: note.id || noteToSlug(note),
    date: note.date || getLocalDateStr(0),
    ...(typeof note.order === "number" && Number.isFinite(note.order) ? { order: note.order } : {}),
    ...(note.starred ? { starred: true } : {}),
    ...(note.isDiscovery ? { isDiscovery: true } : {}),
    ...(note.source ? { source: note.source } : {}),
    ...(note.backlogId ? { backlogId: note.backlogId } : {}),
    ...(note.discoveryId ? { discoveryId: note.discoveryId } : {}),
    ...(Array.isArray(note.discoveryIds) && note.discoveryIds.length ? { discoveryIds: note.discoveryIds } : {}),
  };
  return `# ${title}\n\n${body}\n\n<!-- cockpit-meta: ${JSON.stringify(meta)} -->\n`;
}

function parseNoteMarkdown(item) {
  const slug = String(item?.slug || "").trim();
  let content = String(item?.content || "");
  let meta = {};
  const metaMatch = content.match(/<!--\s*cockpit-meta:\s*(\{[\s\S]*?\})\s*-->\s*$/);
  if (metaMatch) {
    try {
      meta = JSON.parse(metaMatch[1]);
    } catch {
      meta = {};
    }
    content = content.slice(0, metaMatch.index).trimEnd();
  }
  const headingMatch = content.match(/^#\s+([^\n]+)\n*/);
  const title = (item?.title || (headingMatch ? headingMatch[1].trim() : "") || slug || "Untitled Note").trim();
  if (headingMatch) {
    content = content.slice(headingMatch[0].length).trimStart();
  }
  return {
    id: String(meta.id || slug || `note-${Date.now().toString(36)}`),
    slug: slug || String(meta.id || ""),
    date: String(meta.date || (item?.updatedAt ? String(item.updatedAt).slice(0, 10) : getLocalDateStr(0))),
    order: typeof meta.order === "number" && Number.isFinite(meta.order) ? meta.order : undefined,
    title,
    html: content,
    starred: Boolean(meta.starred),
    isDiscovery: Boolean(meta.isDiscovery),
    source: typeof meta.source === "string" ? meta.source : undefined,
    backlogId: typeof meta.backlogId === "string" ? meta.backlogId : undefined,
    discoveryId: typeof meta.discoveryId === "string" ? meta.discoveryId : undefined,
    discoveryIds: Array.isArray(meta.discoveryIds) ? meta.discoveryIds : undefined,
    updatedAt: item?.updatedAt || new Date().toISOString(),
  };
}

function compareNotesByOrder(a, b) {
  const aHas = typeof a.order === "number" && Number.isFinite(a.order);
  const bHas = typeof b.order === "number" && Number.isFinite(b.order);
  if (aHas && bHas) return a.order - b.order;
  if (aHas) return -1;
  if (bHas) return 1;
  return 0;
}

function getOrderedDayNotes(dateStr) {
  return store.notesState.notes.filter((n) => n.date === dateStr).sort(compareNotesByOrder);
}

function getNextNoteOrder(dateStr) {
  const dayNotes = getOrderedDayNotes(dateStr);
  let maxOrder = 0;
  for (const n of dayNotes) {
    if (typeof n.order === "number" && Number.isFinite(n.order) && n.order > maxOrder) {
      maxOrder = n.order;
    }
  }
  if (maxOrder === 0 && dayNotes.length > 0) {
    maxOrder = dayNotes.length * ORDER_STEP;
  }
  return maxOrder + ORDER_STEP;
}

export async function loadNotes() {
  try {
    const index = await commandClient.getNotesIndex();
    const fetched = await Promise.all(index.map((entry) => commandClient.getNote(entry.slug)));
    const notes = fetched.filter(Boolean).map(parseNoteMarkdown).sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return compareNotesByOrder(a, b);
    });
    return { notes };
  } catch (err) {
    console.warn("Could not load notes from /api/notes, starting empty.", err);
    return { notes: [] };
  }
}

async function createNoteOnServer(note) {
  const slug = noteToSlug(note);
  note.slug = slug;
  const created = await commandClient.createNote({
    slug,
    title: (note.title || "").trim() || slug,
    content: serializeNoteMarkdown(note),
  });
  note.updatedAt = created.updatedAt;
  return note;
}

async function patchNoteWithRollback(note, snapshot, onDone) {
  const slug = noteToSlug(note);
  note.slug = slug;
  const expectedUpdatedAt = typeof snapshot.updatedAt === "string" ? snapshot.updatedAt : "";
  try {
    const saved = await commandClient.patchNote(slug, {
      expectedUpdatedAt,
      title: (note.title || "").trim() || slug,
      content: serializeNoteMarkdown(note),
    });
    if (saved && typeof saved.updatedAt === "string") {
      note.updatedAt = saved.updatedAt;
    }
    onDone?.(true);
    return true;
  } catch {
    Object.assign(note, snapshot);
    renderNotesList();
    if (ui.selectedNoteId === note.id) {
      renderNoteEditor();
    }
    onDone?.(false);
    return false;
  }
}

export async function importSemicolonMeetings() {
  if (!els.notesImportInput) return;
  const raw = els.notesImportInput.value.trim();
  if (!raw) return;

  const targetDate = (els.notesImportDate && els.notesImportDate.value) || getLocalDateStr(0);
  const titles = raw
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!titles.length) return;

  let nextOrder = getNextNoteOrder(targetDate);
  const createdIds = [];
  for (let idx = 0; idx < titles.length; idx++) {
    const title = titles[idx];
    const id = "note-" + Date.now().toString(36) + "-" + idx + Math.random().toString(36).slice(2, 4);
    const note = {
      id,
      slug: id,
      date: targetDate,
      order: nextOrder,
      title,
      html: "",
      updatedAt: "",
    };
    nextOrder += ORDER_STEP;
    try {
      await createNoteOnServer(note);
      store.notesState.notes.push(note);
      createdIds.push(id);
    } catch (err) {
      console.warn("Could not import meeting note:", err);
    }
  }
  if (!createdIds.length) return;

  els.notesImportInput.value = "";
  els.importMeetingsModal?.classList.add("hidden");
  ui.selectedNoteId = createdIds[0];
  ensureDateOffsetVisible(targetDate);
  renderNotesList();
  renderNoteEditor();
}

export async function addMeetingNote() {
  flushPendingNoteSave();
  const targetDate = (els.notesImportDate && els.notesImportDate.value) || getLocalDateStr(0);
  const id = "note-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const newNote = {
    id,
    slug: id,
    date: targetDate,
    order: getNextNoteOrder(targetDate),
    title: "Untitled Meeting",
    html: "",
    updatedAt: "",
  };
  try {
    await createNoteOnServer(newNote);
  } catch (err) {
    console.warn("Could not create meeting note:", err);
    return;
  }
  store.notesState.notes.push(newNote);
  ui.selectedNoteId = newNote.id;
  ensureDateOffsetVisible(targetDate);
  renderNotesList();
  renderNoteEditor();
  if (els.noteTitleInput) {
    els.noteTitleInput.focus();
    els.noteTitleInput.select();
  }
}

function isWeekendDate(dateStr) {
  const day = new Date(dateStr + "T00:00:00").getDay();
  return day === 0 || day === 6;
}

function hasNotesOnDate(dateStr) {
  return store.notesState.notes.some((n) => n.date === dateStr);
}

const DEFAULT_NOTES_START_OFFSET = -14;
const NOTES_CHUNK_WEEKDAYS = 5;
let notesNeedsInitialScroll = true;
let isAdjustingNotesScroll = false;

function stepNotesOffset(fromOffset, direction) {
  let next = fromOffset + direction;
  for (let i = 0; i < 7; i++) {
    const dateStr = getLocalDateStr(next);
    if (!isWeekendDate(dateStr) || hasNotesOnDate(dateStr)) {
      return next;
    }
    next += direction;
  }
  return next;
}

function stepNotesWeekdays(fromOffset, count, direction) {
  let offset = fromOffset;
  for (let i = 0; i < count; i++) {
    offset = stepNotesOffset(offset, direction);
  }
  return offset;
}

function scrollTodayIntoView() {
  const pane = els.notesListPane;
  if (!pane) return;
  const todayHeader = pane.querySelector(".notes-day-header.is-today");
  const todayGroup = todayHeader?.closest(".notes-day-group");
  if (!todayGroup) {
    pane.scrollTop = 0;
    return;
  }
  const controls = pane.querySelector(".notes-list-controls");
  const controlsHeight = controls ? controls.offsetHeight : 0;
  isAdjustingNotesScroll = true;
  pane.scrollTop = Math.max(0, todayGroup.offsetTop - controlsHeight - 8);
  requestAnimationFrame(() => {
    isAdjustingNotesScroll = false;
  });
}

function loadEarlierNotesChunk() {
  ui.notesStartOffset = stepNotesWeekdays(ui.notesStartOffset, NOTES_CHUNK_WEEKDAYS, -1);
  renderNotesList();
}

function ensureDateOffsetVisible(dateStr) {
  const today = new Date(getLocalDateStr(0) + "T00:00:00");
  const target = new Date(dateStr + "T00:00:00");
  const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
  if (diffDays < ui.notesStartOffset) ui.notesStartOffset = diffDays;
  if (diffDays > ui.notesEndOffset) ui.notesEndOffset = diffDays;
}

function formatDayLabel(dateStr) {
  const today = getLocalDateStr(0);
  const tomorrow = getLocalDateStr(1);
  const yesterday = getLocalDateStr(-1);
  const d = new Date(dateStr + "T00:00:00");
  const pretty = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (dateStr === today) return `Today — ${pretty}`;
  if (dateStr === tomorrow) return `Tomorrow — ${pretty}`;
  if (dateStr === yesterday) return `Yesterday — ${pretty}`;
  return pretty;
}

export function renderNotesList() {
  if (!els.notesDaysContainer) return;
  const q = ui.activeView === "notes" ? ui.searchQuery : "";
  const todayStr = getLocalDateStr(0);

  let datesToRender = [];
  if (q) {
    const matchingDates = new Set(
      store.notesState.notes
        .filter((n) => {
          const hay = `${n.title} ${stripHtml(n.html || "")}`.toLowerCase();
          return hay.includes(q);
        })
        .map((n) => n.date)
    );
    datesToRender = Array.from(matchingDates).sort((a, b) => b.localeCompare(a));
  } else {
    for (let offset = ui.notesStartOffset; offset <= ui.notesEndOffset; offset++) {
      const dStr = getLocalDateStr(offset);
      if (offset !== 0 && isWeekendDate(dStr) && !hasNotesOnDate(dStr)) continue;
      datesToRender.push(dStr);
    }
    const maxWindowDate = getLocalDateStr(ui.notesEndOffset);
    const extraFutureDates = Array.from(
      new Set(
        store.notesState.notes
          .map((n) => n.date)
          .filter((d) => d && d > maxWindowDate && d > todayStr)
      )
    ).sort();
    datesToRender.push(...extraFutureDates);
    datesToRender.reverse();
  }

  els.notesDaysContainer.innerHTML = "";
  if (!datesToRender.length) {
    els.notesDaysContainer.innerHTML = `<div class="notes-day-empty">No matching meetings.</div>`;
    return;
  }

  datesToRender.forEach((dateStr) => {
    const group = document.createElement("div");
    group.className = "notes-day-group";

    group.addEventListener("dragover", (e) => {
      if (!ui.dragNoteId) return;
      if (e.target instanceof Element && e.target.closest(".note-card")) {
        group.classList.remove("drag-over-end");
        return;
      }
      e.preventDefault();
      group.classList.add("drag-over-end");
    });

    group.addEventListener("dragleave", (e) => {
      if (!(e.relatedTarget instanceof Node) || !group.contains(e.relatedTarget)) {
        group.classList.remove("drag-over-end");
      }
    });

    group.addEventListener("drop", (e) => {
      if (e.target instanceof Element && e.target.closest(".note-card")) return;
      e.preventDefault();
      group.classList.remove("drag-over-end");
      const sourceId = ui.dragNoteId;
      if (!sourceId) return;
      moveNoteToDayEnd(sourceId, dateStr);
    });

    const dayNotes = getOrderedDayNotes(dateStr).filter((n) => {
      if (!q) return true;
      const hay = `${n.title} ${stripHtml(n.html || "")}`.toLowerCase();
      return hay.includes(q);
    });

    const header = document.createElement("div");
    header.className = "notes-day-header" + (dateStr === todayStr ? " is-today" : "");
    header.innerHTML = `<span>${escapeHtml(formatDayLabel(dateStr))}</span><span>${dayNotes.length}</span>`;
    group.appendChild(header);

    if (!dayNotes.length) {
      const empty = document.createElement("div");
      empty.className = "notes-day-empty";
      empty.textContent = "No meetings logged.";
      group.appendChild(empty);
    } else {
      dayNotes.forEach((note) => {
        const card = document.createElement("div");
        card.className = "note-card" + (note.id === ui.selectedNoteId ? " selected" : "");
        card.draggable = true;
        card.dataset.noteId = note.id;

        const plainBody = stripHtml(note.html || "").trim();
        let snippet = plainBody.slice(0, 90);
        if (q && plainBody) {
          const mIdx = plainBody.toLowerCase().indexOf(q);
          if (mIdx > 60) {
            const start = Math.max(0, mIdx - 25);
            snippet = (start > 0 ? "…" : "") + plainBody.slice(start, start + 90);
          }
        }
        card.innerHTML = `
          <div class="note-card-main">
            <div class="note-card-title">${highlightTextHtml(note.title || "Untitled Meeting", q)}</div>
            <div class="note-card-snippet">${snippet ? highlightTextHtml(snippet, q) : "No notes yet"}</div>
          </div>
        `;

        const starBtn = document.createElement("button");
        starBtn.type = "button";
        starBtn.className = "star-toggle note-card-star" + (note.starred ? " is-starred" : "");
        starBtn.textContent = note.starred ? "★" : "☆";
        starBtn.title = note.starred ? "Unstar meeting" : "Star meeting";
        starBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const snapshot = { ...note };
          note.starred = !note.starred;
          starBtn.classList.toggle("is-starred", note.starred);
          starBtn.textContent = note.starred ? "★" : "☆";
          patchNoteWithRollback(note, snapshot);
        });
        card.appendChild(starBtn);

        card.addEventListener("click", () => {
          flushPendingNoteSave();
          ui.selectedNoteId = note.id;
          renderNotesList();
          renderNoteEditor();
        });

        card.addEventListener("dragstart", (e) => {
          ui.dragNoteId = note.id;
          card.classList.add("dragging");
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", note.id);
          }
        });

        card.addEventListener("dragend", () => {
          ui.dragNoteId = null;
          card.classList.remove("dragging");
          els.notesDaysContainer
            .querySelectorAll(".drag-over, .drag-over-after, .drag-over-end")
            .forEach((el) => el.classList.remove("drag-over", "drag-over-after", "drag-over-end"));
        });

        card.addEventListener("dragover", (e) => {
          if (!ui.dragNoteId || ui.dragNoteId === note.id) return;
          e.preventDefault();
          const rect = card.getBoundingClientRect();
          const placeAfter = e.clientY > rect.top + rect.height / 2;
          card.classList.toggle("drag-over", !placeAfter);
          card.classList.toggle("drag-over-after", placeAfter);
        });

        card.addEventListener("dragleave", () => {
          card.classList.remove("drag-over", "drag-over-after");
        });

        card.addEventListener("drop", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const rect = card.getBoundingClientRect();
          const placeAfter = e.clientY > rect.top + rect.height / 2;
          card.classList.remove("drag-over", "drag-over-after");
          const sourceId = ui.dragNoteId;
          if (!sourceId || sourceId === note.id) return;
          reorderNoteRelative(sourceId, note.id, placeAfter);
        });

        group.appendChild(card);
      });
    }

    els.notesDaysContainer.appendChild(group);
  });

  if (!q && notesNeedsInitialScroll && els.notesListPane && els.notesListPane.clientHeight > 0) {
    notesNeedsInitialScroll = false;
    scrollTodayIntoView();
  }
}

export function updateNoteActionButtonsVisibility(note) {
  const isDiscoveryNote = Boolean(note && (note.isDiscovery || note.backlogId));
  const hasLoggedDiscovery = Boolean(note && note.discoveryId);
  const btnConvertToDisc = document.getElementById("btn-convert-to-discovery");
  if (btnConvertToDisc) {
    btnConvertToDisc.classList.toggle("hidden", !note || isDiscoveryNote || hasLoggedDiscovery);
  }
  const btnNoteToDisc = document.getElementById("btn-note-to-discovery");
  if (btnNoteToDisc) {
    btnNoteToDisc.classList.toggle("hidden", !isDiscoveryNote || hasLoggedDiscovery);
  }
  const btnNoteViewDisc = document.getElementById("btn-note-view-discovery");
  if (btnNoteViewDisc) {
    btnNoteViewDisc.classList.toggle("hidden", !Boolean(note && note.discoveryId));
  }
  const btnProcessTodos = document.getElementById("btn-process-todos");
  if (btnProcessTodos) {
    const text = els.noteRichEditor && ui.selectedNoteId === note?.id
      ? els.noteRichEditor.textContent || ""
      : stripHtml(note?.html || "");
    btnProcessTodos.classList.toggle("hidden", !/@todo\b/i.test(text));
  }
}

export function renderNoteEditor() {
  if (!els.notesEditorEmpty || !els.notesEditorActive) return;
  const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (!note) {
    els.notesEditorEmpty.classList.remove("hidden");
    els.notesEditorActive.classList.add("hidden");
    return;
  }

  els.notesEditorEmpty.classList.add("hidden");
  els.notesEditorActive.classList.remove("hidden");
  els.noteTitleInput.value = note.title || "";
  els.noteDateBadge.textContent = formatDayLabel(note.date);
  if (els.noteRescheduleDate) {
    els.noteRescheduleDate.value = note.date || getLocalDateStr(0);
  }
  els.noteRichEditor.innerHTML = sanitizeTodoHtml(note.html || "");
  updateNoteActionButtonsVisibility(note);
  hydrateEditorMedia(els.noteRichEditor);
  els.notesSaveFeedback.classList.remove("is-saving");
  els.notesSaveFeedback.textContent = "";
  highlightNoteEditorMatches(true);
}

function highlightTextHtml(text, query) {
  if (!query) return escapeHtml(text);
  const lower = text.toLowerCase();
  const qLen = query.length;
  let out = "";
  let idx = 0;
  let matchIdx;
  while ((matchIdx = lower.indexOf(query, idx)) !== -1) {
    out += escapeHtml(text.slice(idx, matchIdx));
    out += `<mark class="search-highlight">${escapeHtml(text.slice(matchIdx, matchIdx + qLen))}</mark>`;
    idx = matchIdx + qLen;
  }
  out += escapeHtml(text.slice(idx));
  return out;
}

export function unwrapNoteSearchHighlights() {
  if (!els.noteRichEditor) return;
  const marks = els.noteRichEditor.querySelectorAll("mark.search-highlight");
  if (!marks.length) return;
  marks.forEach((mark) => {
    mark.replaceWith(document.createTextNode(mark.textContent || ""));
  });
  els.noteRichEditor.normalize();
}

export function highlightNoteEditorMatches(scrollToFirst = false) {
  if (!els.noteRichEditor) return;
  unwrapNoteSearchHighlights();
  if (ui.activeView !== "notes" || !ui.searchQuery) return;
  if (els.notesEditorActive?.classList.contains("hidden")) return;

  const q = ui.searchQuery;
  const qLen = q.length;
  const walker = document.createTreeWalker(els.noteRichEditor, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.textContent.toLowerCase().includes(q)) {
      textNodes.push(node);
    }
  }

  let firstMark = null;
  textNodes.forEach((tNode) => {
    const raw = tNode.textContent;
    const lower = raw.toLowerCase();
    const frag = document.createDocumentFragment();
    let idx = 0;
    let matchIdx;
    while ((matchIdx = lower.indexOf(q, idx)) !== -1) {
      if (matchIdx > idx) {
        frag.appendChild(document.createTextNode(raw.slice(idx, matchIdx)));
      }
      const mark = document.createElement("mark");
      mark.className = "search-highlight";
      mark.textContent = raw.slice(matchIdx, matchIdx + qLen);
      if (!firstMark) firstMark = mark;
      frag.appendChild(mark);
      idx = matchIdx + qLen;
    }
    if (idx < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(idx)));
    }
    tNode.replaceWith(frag);
  });

  if (firstMark && scrollToFirst && document.activeElement !== els.noteRichEditor) {
    firstMark.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function scheduleNoteSave(immediate = false) {
  const currentNote = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (currentNote) {
    dirtyNoteIds.add(currentNote.id);
    updateNoteActionButtonsVisibility(currentNote);
  }
  if (ui.notesSaveTimer) {
    clearTimeout(ui.notesSaveTimer);
    ui.notesSaveTimer = null;
  }
  if (immediate) {
    commitNoteSave();
    return;
  }
  if (ui.notesFeedbackTimer) {
    clearTimeout(ui.notesFeedbackTimer);
    ui.notesFeedbackTimer = null;
  }
  els.notesSaveFeedback.classList.add("is-saving");
  els.notesSaveFeedback.textContent = "Saving...";
  ui.notesSaveTimer = setTimeout(() => {
    ui.notesSaveTimer = null;
    commitNoteSave();
  }, 450);
}

export function flushPendingNoteSave() {
  if (ui.notesSaveTimer) {
    clearTimeout(ui.notesSaveTimer);
    ui.notesSaveTimer = null;
  }
  if (ui.selectedNoteId && dirtyNoteIds.has(ui.selectedNoteId)) {
    commitNoteSave();
  }
}

function commitNoteSave() {
  const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (!note || !dirtyNoteIds.has(note.id)) return;

  dirtyNoteIds.delete(note.id);
  const snapshot = { ...note };
  note.title = els.noteTitleInput.value.trim() || "Untitled Meeting";
  note.html = sanitizeTodoHtml(els.noteRichEditor.innerHTML);

  patchNoteWithRollback(note, snapshot, (ok) => {
    renderNotesList();
    els.notesSaveFeedback.classList.remove("is-saving");
    els.notesSaveFeedback.textContent = ok ? "Saved ✓" : "Save failed";
    if (ui.notesFeedbackTimer) clearTimeout(ui.notesFeedbackTimer);
    ui.notesFeedbackTimer = setTimeout(() => {
      els.notesSaveFeedback.textContent = "";
    }, ok ? 1500 : 3000);
  });
}

async function deleteSelectedNote() {
  if (!ui.selectedNoteId) return;
  if (ui.notesSaveTimer) {
    clearTimeout(ui.notesSaveTimer);
    ui.notesSaveTimer = null;
  }
  const doomed = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (!doomed) return;
  const doomedSlug = noteToSlug(doomed);
  try {
    await commandClient.deleteNote(doomedSlug);
  } catch (err) {
    console.warn("Could not delete note:", err);
    return;
  }
  dirtyNoteIds.delete(doomed.id);
  store.notesState.notes = store.notesState.notes.filter((n) => n.id !== ui.selectedNoteId);
  ui.selectedNoteId = store.notesState.notes.find((n) => n.date === getLocalDateStr(0))?.id || store.notesState.notes[0]?.id || null;
  renderNotesList();
  renderNoteEditor();
}

function insertNoteIntoDay(moved, targetDate, insertIdx, dayNotes) {
  const prev = insertIdx > 0 ? dayNotes[insertIdx - 1] : null;
  const next = insertIdx < dayNotes.length ? dayNotes[insertIdx] : null;
  const needsRespace =
    dayNotes.some((n) => typeof n.order !== "number" || !Number.isFinite(n.order)) ||
    (prev && next && Math.abs(next.order - prev.order) < ORDER_EPSILON);

  if (needsRespace) {
    dayNotes.splice(insertIdx, 0, moved);
    const patches = [];
    dayNotes.forEach((n, idx) => {
      const nextOrder = (idx + 1) * ORDER_STEP;
      if (n === moved || n.order !== nextOrder || n.date !== targetDate) {
        const snap = { ...n };
        n.date = targetDate;
        n.order = nextOrder;
        patches.push(patchNoteWithRollback(n, snap));
      }
    });
    void Promise.all(patches);
  } else {
    const snapshot = { ...moved };
    moved.date = targetDate;
    if (prev && next) moved.order = (prev.order + next.order) / 2;
    else if (next) moved.order = next.order - ORDER_STEP;
    else if (prev) moved.order = prev.order + ORDER_STEP;
    else moved.order = ORDER_STEP;
    patchNoteWithRollback(moved, snapshot);
  }

  renderNotesList();
  if (ui.selectedNoteId === moved.id) {
    renderNoteEditor();
  }
}

function reorderNoteRelative(sourceId, targetId, placeAfter = false) {
  if (sourceId === targetId) return;
  const moved = store.notesState.notes.find((n) => n.id === sourceId);
  const target = store.notesState.notes.find((n) => n.id === targetId);
  if (!moved || !target) return;

  const targetDate = target.date;
  const dayNotes = getOrderedDayNotes(targetDate).filter((n) => n.id !== moved.id);
  const targetIdx = dayNotes.findIndex((n) => n.id === targetId);
  if (targetIdx === -1) return;

  insertNoteIntoDay(moved, targetDate, placeAfter ? targetIdx + 1 : targetIdx, dayNotes);
}

function moveNoteToDayEnd(sourceId, targetDate) {
  const moved = store.notesState.notes.find((n) => n.id === sourceId);
  if (!moved || !targetDate) return;
  const dayNotes = getOrderedDayNotes(targetDate).filter((n) => n.id !== moved.id);
  insertNoteIntoDay(moved, targetDate, dayNotes.length, dayNotes);
}

function rescheduleSelectedNote(newDate) {
  const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (!note || !newDate || note.date === newDate) return;
  flushPendingNoteSave();
  const snapshot = { ...note };
  note.order = getNextNoteOrder(newDate);
  note.date = newDate;
  ensureDateOffsetVisible(newDate);
  patchNoteWithRollback(note, snapshot);
  renderNotesList();
  renderNoteEditor();
}

let notesDiscoveryOpener = null;
let notesDiscoveryViewer = null;

export function registerNotesDiscoveryOpener(fn) {
  notesDiscoveryOpener = fn;
}

export function registerNotesDiscoveryViewer(fn) {
  notesDiscoveryViewer = fn;
}

export function linkNoteToDiscovery(noteId, discoveryId) {
  if (!noteId || !discoveryId) return;
  const note = store.notesState.notes.find((n) => n.id === noteId);
  if (!note) return;
  const snapshot = { ...note };
  note.discoveryId = discoveryId;
  patchNoteWithRollback(note, snapshot);
  if (ui.selectedNoteId === note.id) {
    renderNoteEditor();
  }
}

export function unlinkNoteDiscovery(discoveryId) {
  if (!discoveryId) return;
  for (const n of store.notesState.notes) {
    if (n.discoveryId === discoveryId) {
      const snapshot = { ...n };
      delete n.discoveryId;
      patchNoteWithRollback(n, snapshot);
      renderNoteEditor();
    }
  }
}

export function hasNoteById(noteId) {
  if (!noteId) return false;
  return store.notesState.notes.some((n) => n.id === noteId);
}

function htmlToMultilineText(html) {
  if (!html) return "";
  const div = document.createElement("div");
  div.innerHTML = sanitizeTodoHtml(html);
  const blocks = div.querySelectorAll("p, div, li, h1, h2, h3, h4");
  if (blocks.length > 0) {
    const lines = [];
    blocks.forEach((b) => {
      if (b.querySelector("p, div, li")) return;
      const t = (b.textContent || "").trim();
      if (t) lines.push(b.tagName === "LI" ? `- ${t}` : t);
    });
    if (lines.length > 0) return lines.join("\n");
  }
  return (div.textContent || "").trim();
}

export function getNoteContentById(noteId) {
  const note = store.notesState.notes.find((n) => n.id === noteId);
  if (!note) return { text: "", html: "" };
  const rawHtml =
    ui.selectedNoteId === note.id && els.noteRichEditor && ui.activeView === "notes"
      ? els.noteRichEditor.innerHTML
      : note.html || "";
  return {
    text: htmlToMultilineText(rawHtml),
    html: sanitizeTodoHtml(rawHtml),
  };
}

export function getNotePlainTextById(noteId) {
  return getNoteContentById(noteId).text;
}

export async function createNoteFromDiscoveryBacklog(backlogItem) {
  flushPendingNoteSave();
  const targetDate = backlogItem?.scheduledDate || getLocalDateStr(0);
  const title = `Interview: ${backlogItem?.title || "Participant"}${backlogItem?.topic ? ` — ${backlogItem.topic}` : ""}`;
  const problems = Array.isArray(backlogItem?.linkedProblems) && backlogItem.linkedProblems.length
    ? backlogItem.linkedProblems.join(", ")
    : "None";

  const rawPrepNotes = String(backlogItem?.notes || "").trim();
  let prepHtml = "<p><br></p>";
  if (rawPrepNotes) {
    if (/<\/?[a-z][\s\S]*?>/i.test(rawPrepNotes)) {
      const sanitizedPrep = sanitizeTodoHtml(rawPrepNotes);
      if (sanitizedPrep && (stripHtml(sanitizedPrep).trim() || /<img\b/i.test(sanitizedPrep))) {
        prepHtml = sanitizedPrep;
      }
    } else {
      const prepLines = rawPrepNotes
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (prepLines.length) {
        prepHtml = `<ul>${prepLines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
      }
    }
  }

  const html = sanitizeTodoHtml(
    `<p><strong>Persona:</strong> ${escapeHtml(backlogItem?.persona || "PM")} · <strong>Type:</strong> ${escapeHtml(backlogItem?.type || "Interview")}</p>` +
    `<p><strong>Topic:</strong> ${escapeHtml(backlogItem?.topic || "General")}</p>` +
    `<p><strong>Linked Problems:</strong> ${escapeHtml(problems)}</p>` +
    `<p><strong>Prep Questions &amp; Notes:</strong></p>` +
    prepHtml +
    `<p><strong>Session Notes:</strong></p><p><br></p>`
  );

  const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const note = {
    id,
    slug: id,
    date: targetDate,
    title,
    html,
    isDiscovery: true,
    backlogId: backlogItem?.id || "",
    updatedAt: "",
  };

  try {
    await createNoteOnServer(note);
  } catch (err) {
    console.warn("Could not create discovery note:", err);
    return null;
  }
  store.notesState.notes.unshift(note);
  openNoteById(note.id);
  return note.id;
}

export async function convertSelectedNoteToDiscovery() {
  if (ui.notesSaveTimer) {
    clearTimeout(ui.notesSaveTimer);
    ui.notesSaveTimer = null;
  }
  const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  if (!note || note.isDiscovery || note.backlogId || note.discoveryId) return false;

  dirtyNoteIds.delete(note.id);
  const snapshot = { ...note };
  if (els.noteTitleInput) {
    note.title = els.noteTitleInput.value.trim() || "Untitled Meeting";
  }
  const currentRawHtml = els.noteRichEditor ? els.noteRichEditor.innerHTML : note.html || "";
  const existingHtml = sanitizeTodoHtml(currentRawHtml).trim();
  const headerHtml =
    `<p><strong>Persona:</strong> PM · <strong>Type:</strong> Interview</p>` +
    `<p><strong>Topic:</strong> ${escapeHtml(note.title || "General")}</p>` +
    `<p><strong>Linked Problems:</strong> None</p>` +
    `<p><strong>Session Notes:</strong></p>`;
  const combinedHtml = existingHtml && existingHtml !== "<p><br></p>"
    ? sanitizeTodoHtml(`${headerHtml}${existingHtml}`)
    : sanitizeTodoHtml(`${headerHtml}<p><br></p>`);

  note.html = combinedHtml;
  note.isDiscovery = true;
  note.source = "manual_promoted";

  if (els.noteRichEditor && ui.selectedNoteId === note.id) {
    els.noteRichEditor.innerHTML = note.html;
  }
  renderNotesList();
  updateNoteActionButtonsVisibility(note);
  return patchNoteWithRollback(note, snapshot);
}

export function openNoteById(noteId) {
  const note = store.notesState.notes.find((n) => n.id === noteId);
  if (!note) return;
  ui.selectedNoteId = note.id;
  ensureDateOffsetVisible(note.date);
  switchView("notes");
}

function stripTagFromNode(root, regex) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (regex.test(node.textContent)) {
      node.textContent = node.textContent.replace(regex, "");
      break;
    }
  }
}

function replaceTagWithCheck(root, regex) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (regex.test(node.textContent)) {
      node.textContent = node.textContent.replace(regex, "☑");
      break;
    }
  }
}

async function processNoteTodoTags() {
  if (!els.noteRichEditor || !ui.selectedNoteId) return;
  const sourceNote = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
  const editor = els.noteRichEditor;
  const tagRegex = /@todo\b[:\s-]*/i;
  const pendingTodos = [];

  const candidates = Array.from(editor.querySelectorAll("li, p, div")).filter((el) => {
    const hasChildBlocks = Array.from(el.querySelectorAll("li, p, div")).some((c) => tagRegex.test(c.textContent || ""));
    return !hasChildBlocks && tagRegex.test(el.textContent || "");
  });

  const sourceMeta = {
    sourceNoteId: sourceNote?.id || "",
    sourceNoteTitle: sourceNote?.title || "Meeting",
    sourceNoteDate: sourceNote?.date || "",
  };

  if (candidates.length) {
    candidates.forEach((el) => {
      const clone = el.cloneNode(true);
      stripTagFromNode(clone, tagRegex);
      const cleanedHtml = sanitizeTodoHtml(clone.innerHTML).trim();
      const cleanedText = stripHtml(cleanedHtml).trim();
      if (cleanedText) {
        pendingTodos.push({
          id: "todo-" + Date.now().toString(36) + "-" + pendingTodos.length + Math.random().toString(36).slice(2, 5),
          text: cleanedText,
          status: "todo",
          done: false,
          priority: "none",
          starred: false,
          html: cleanedHtml,
          targetDate: "",
          blocked: false,
          requestor: "",
          ...sourceMeta,
        });
        replaceTagWithCheck(el, /@todo\b/i);
      }
    });
  } else if (tagRegex.test(editor.textContent || "")) {
    Array.from(editor.childNodes).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && tagRegex.test(node.textContent || "")) {
        const text = node.textContent.replace(tagRegex, "").trim();
        if (text) {
          pendingTodos.push({
            id: "todo-" + Date.now().toString(36) + "-" + pendingTodos.length + Math.random().toString(36).slice(2, 5),
            text,
            status: "todo",
            done: false,
            priority: "none",
            starred: false,
            html: escapeHtml(text),
            targetDate: "",
            blocked: false,
            requestor: "",
            ...sourceMeta,
          });
          node.textContent = node.textContent.replace(/@todo\b/i, "☑");
        }
      }
    });
  }

  let addedCount = 0;
  for (const todoPayload of pendingTodos) {
    const created = await createTodoItem(todoPayload);
    if (created) addedCount++;
  }

  if (addedCount > 0) {
    if (sourceNote) dirtyNoteIds.add(sourceNote.id);
    commitNoteSave();
    els.notesSaveFeedback.classList.remove("is-saving");
    els.notesSaveFeedback.textContent = `Added ${addedCount} to-do${addedCount > 1 ? "s" : ""} ✓`;
    if (ui.notesFeedbackTimer) clearTimeout(ui.notesFeedbackTimer);
    ui.notesFeedbackTimer = setTimeout(() => {
      els.notesSaveFeedback.textContent = "";
    }, 2200);
  } else {
    els.notesSaveFeedback.classList.remove("is-saving");
    els.notesSaveFeedback.textContent = "No @todo tags found";
    if (ui.notesFeedbackTimer) clearTimeout(ui.notesFeedbackTimer);
    ui.notesFeedbackTimer = setTimeout(() => {
      els.notesSaveFeedback.textContent = "";
    }, 1800);
  }
}

export function bindNotesEvents() {
  if (els.notesImportDate) {
    els.notesImportDate.value = getLocalDateStr(0);
  }
  els.btnImportMeetingsOpen?.addEventListener("click", () => {
    if (els.notesImportDate && !els.notesImportDate.value) {
      els.notesImportDate.value = getLocalDateStr(0);
    }
    els.importMeetingsModal?.classList.remove("hidden");
    els.notesImportInput?.focus();
  });
  document.getElementById("btn-close-import-modal")?.addEventListener("click", () => {
    els.importMeetingsModal?.classList.add("hidden");
  });
  document.getElementById("btn-cancel-import-modal")?.addEventListener("click", () => {
    els.importMeetingsModal?.classList.add("hidden");
  });
  els.importMeetingsModal?.addEventListener("click", (e) => {
    if (e.target === els.importMeetingsModal) els.importMeetingsModal.classList.add("hidden");
  });
  document.getElementById("btn-import-meetings")?.addEventListener("click", importSemicolonMeetings);
  els.notesImportInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      importSemicolonMeetings();
    }
  });
  document.getElementById("btn-reschedule-note")?.addEventListener("click", () => {
    if (!els.noteRescheduleDate) return;
    if (typeof els.noteRescheduleDate.showPicker === "function") {
      els.noteRescheduleDate.showPicker();
    } else {
      els.noteRescheduleDate.focus();
      els.noteRescheduleDate.click();
    }
  });
  els.noteRescheduleDate?.addEventListener("change", () => {
    if (els.noteRescheduleDate.value) {
      rescheduleSelectedNote(els.noteRescheduleDate.value);
    }
  });
  document.getElementById("btn-process-todos")?.addEventListener("click", processNoteTodoTags);
  document.getElementById("btn-convert-to-discovery")?.addEventListener("click", () => {
    convertSelectedNoteToDiscovery();
  });
  document.getElementById("btn-note-to-discovery")?.addEventListener("click", () => {
    flushPendingNoteSave();
    const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note || !notesDiscoveryOpener) return;
    const { text, html } = getNoteContentById(note.id);
    notesDiscoveryOpener({ note, text, html });
  });
  document.getElementById("btn-note-view-discovery")?.addEventListener("click", () => {
    flushPendingNoteSave();
    const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note?.discoveryId || !notesDiscoveryViewer) return;
    notesDiscoveryViewer(note.discoveryId);
  });
  document.getElementById("btn-notes-today")?.addEventListener("click", () => {
    ui.notesStartOffset = DEFAULT_NOTES_START_OFFSET;
    ui.notesEndOffset = 0;
    notesNeedsInitialScroll = true;
    renderNotesList();
  });
  els.notesListPane?.addEventListener("scroll", () => {
    const el = els.notesListPane;
    if (isAdjustingNotesScroll) return;
    if (ui.activeView === "notes" && ui.searchQuery) return;
    if (el.scrollHeight <= el.clientHeight) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      loadEarlierNotesChunk();
    }
  });
  els.noteTitleInput?.addEventListener("input", () => scheduleNoteSave(false));
  document.getElementById("btn-delete-note")?.addEventListener("click", () => {
    const note = store.notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note) return;
    const label = (note.title || "").trim() || "this meeting note";
    openConfirmDeleteModal({
      title: "Delete Meeting",
      message: `Delete "${label}"? This cannot be undone.`,
      onConfirm: deleteSelectedNote,
    });
  });
  if (els.noteRichEditor) {
    attachRichTextBehaviors(els.noteRichEditor, () => scheduleNoteSave(false), { allowImages: true });
    attachNoteImageResizeOverlay(els.noteRichEditor, () => scheduleNoteSave(false));
  }
  const lightboxModal = document.getElementById("media-lightbox-modal");
  document.getElementById("btn-close-media-lightbox")?.addEventListener("click", closeMediaLightbox);
  lightboxModal?.addEventListener("click", (e) => {
    if (e.target === lightboxModal) closeMediaLightbox();
  });
}
