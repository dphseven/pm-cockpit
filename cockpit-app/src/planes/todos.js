/**
 * @fileoverview To-Dos plane (`todos.json`): filtering, priority/star sorting, inline
 * status/priority cycling, rich-text editing, and source-note jump links.
 *
 * Guidelines & Agent Considerations:
 * - `ui.pendingDoneIds` / `ui.pendingDoneTimers` give users a 1.2s grace window before
 *   newly completed to-dos disappear when "Show Done" is off.
 * - Cross-plane navigation to a source meeting note uses `registerTodosNoteOpener()`
 *   (wired to `openNoteById` in `main.js`).
 * - Always pass `todo.html` through `sanitizeTodoHtml()` before rendering or saving.
 */

import { fetchCollection, saveCollection } from "../core/env.js";
import { store, ui, els, TODOS_STORAGE_KEY, writeFolderJson, saveViewPrefs } from "../core/state.js";
import { sanitizeTodoHtml, stripHtml, attachRichTextBehaviors } from "../core/richText.js";
import { openConfirmDeleteModal } from "../core/confirmModal.js";
import { getLocalDateStr } from "../core/utils.js";

let openNoteByIdHandler = null;
let pinnedNewTodoId = null;

export function registerTodosNoteOpener(fn) {
  openNoteByIdHandler = fn;
}

function normalizeTodoItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    ...safe,
    id: String(safe.id || `todo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    text: String(safe.text || ""),
    html: safe.html ? String(safe.html) : "",
    status: ["todo", "doing", "done"].includes(safe.status) ? safe.status : (safe.done ? "done" : "todo"),
    done: Boolean(safe.done || safe.status === "done"),
    starred: Boolean(safe.starred),
    priority: ["P0", "P1", "P2", "someday", "none"].includes(safe.priority) ? safe.priority : "none",
    targetDate: String(safe.targetDate || ""),
    sourceNoteId: safe.sourceNoteId ? String(safe.sourceNoteId) : "",
    sourceNoteTitle: safe.sourceNoteTitle ? String(safe.sourceNoteTitle) : "",
    createdAt: safe.createdAt || new Date().toISOString(),
  };
}

export async function loadTodos() {
  try {
    const parsed = await fetchCollection("todos", TODOS_STORAGE_KEY);
    const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.todos) ? parsed.todos : null);
    if (list) {
      return { todos: list.map(normalizeTodoItem) };
    }
  } catch (err) {
    console.warn("Could not load todos collection, starting empty.", err);
  }
  return { todos: [] };
}

export async function persistTodos() {
  await saveCollection("todos", store.todosState.todos, TODOS_STORAGE_KEY);
  await writeFolderJson("todos.json", store.todosState);
}

const PRIORITY_RANK = { P0: 4, P1: 3, P2: 2, someday: 1, none: 0 };

function compareStarred(a, b) {
  return (b.starred ? 1 : 0) - (a.starred ? 1 : 0);
}

function comparePriority(a, b) {
  return (PRIORITY_RANK[b.priority || "none"] ?? 0) - (PRIORITY_RANK[a.priority || "none"] ?? 0);
}

function compareTargetDate(a, b) {
  const aDate = a.targetDate || "";
  const bDate = b.targetDate || "";
  if (aDate && bDate) return aDate.localeCompare(bDate);
  if (aDate) return -1;
  if (bDate) return 1;
  return 0;
}

export function getFilteredTodos() {
  return store.todosState.todos
    .filter((t) => {
      if (ui.todoStatusFilter !== "all" && t.status !== ui.todoStatusFilter) return false;
      if (ui.todoStatusFilter !== "done" && t.status === "done" && !ui.pendingDoneIds.has(t.id)) {
        return false;
      }
      if (ui.searchQuery) {
        const plain = stripHtml(t.html || "");
        const hay = [plain, t.requestor, t.priority, t.status].join(" ").toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (pinnedNewTodoId) {
        if (a.id === pinnedNewTodoId && b.id !== pinnedNewTodoId) return -1;
        if (b.id === pinnedNewTodoId && a.id !== pinnedNewTodoId) return 1;
      }
      if (ui.todoSortMode === "urgency") {
        return compareTargetDate(a, b) || compareStarred(a, b) || comparePriority(a, b);
      }
      return compareStarred(a, b) || comparePriority(a, b) || compareTargetDate(a, b);
    });
}

function clearPendingTodoResort() {
  if (ui.todoSortTimer) {
    clearTimeout(ui.todoSortTimer);
    ui.todoSortTimer = null;
  }
  pinnedNewTodoId = null;
}

function scheduleTodoResort(delayMs = 900) {
  clearPendingTodoResort();
  ui.todoSortTimer = setTimeout(() => {
    ui.todoSortTimer = null;
    pinnedNewTodoId = null;
    renderTodos();
  }, delayMs);
}

export function addTodo() {
  clearPendingTodoResort();
  const newTodo = {
    id: "todo-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    status: "todo",
    priority: "none",
    starred: false,
    html: "",
    targetDate: "",
    blocked: false,
    requestor: "",
    updatedAt: new Date().toISOString(),
  };
  pinnedNewTodoId = newTodo.id;
  store.todosState.todos.unshift(newTodo);
  persistTodos();
  renderTodos(newTodo.id);
}

function applyTodoDateTheme(dateInput, dateVal) {
  const todayStr = getLocalDateStr(0);
  const hasDate = Boolean(dateVal);
  dateInput.classList.toggle("is-empty", !hasDate);
  dateInput.classList.toggle("is-overdue", hasDate && dateVal < todayStr);
  dateInput.classList.toggle("is-today", hasDate && dateVal === todayStr);
  dateInput.title = !hasDate
    ? "Set target date"
    : dateVal < todayStr
      ? "Past target date"
      : dateVal === todayStr
        ? "Due today"
        : "";
}

export function renderTodos(focusTodoId = null) {
  if (!els.todosTbody) return;
  const items = getFilteredTodos();

  if (!items.length) {
    els.todosTbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align:center; padding: 32px;" class="muted">
          No to-dos match the current filter. Click <strong>+ New To-Do</strong> to add one.
        </td>
      </tr>
    `;
    return;
  }

  els.todosTbody.innerHTML = "";
  items.forEach((todo) => {
    const tr = document.createElement("tr");
    if (todo.status === "done") tr.classList.add("todo-row-done");

    // 1. Status Cycle Pill (To-Do -> Doing -> Done -> To-Do)
    const tdStatus = document.createElement("td");
    const statusOrder = ["todo", "doing", "done"];
    const statusLabels = { todo: "To-Do", doing: "Doing", done: "Done" };
    const curStatus = statusOrder.includes(todo.status) ? todo.status : "todo";
    const statusBtn = document.createElement("button");
    statusBtn.type = "button";
    statusBtn.className = "cycle-pill status-cycle";
    statusBtn.dataset.status = curStatus;
    statusBtn.textContent = statusLabels[curStatus];
    statusBtn.title = "Click to cycle status";
    statusBtn.addEventListener("click", () => {
      const current = statusOrder.includes(todo.status) ? todo.status : "todo";
      const next = statusOrder[(statusOrder.indexOf(current) + 1) % statusOrder.length];
      todo.status = next;
      todo.updatedAt = new Date().toISOString();

      statusBtn.dataset.status = next;
      statusBtn.textContent = statusLabels[next];
      tr.classList.toggle("todo-row-done", next === "done");

      if (ui.pendingDoneTimers[todo.id]) {
        clearTimeout(ui.pendingDoneTimers[todo.id]);
        delete ui.pendingDoneTimers[todo.id];
      }

      if (next === "done" && ui.todoStatusFilter !== "done") {
        ui.pendingDoneIds.add(todo.id);
        ui.pendingDoneTimers[todo.id] = setTimeout(() => {
          ui.pendingDoneIds.delete(todo.id);
          delete ui.pendingDoneTimers[todo.id];
          renderTodos();
        }, 1200);
      } else {
        ui.pendingDoneIds.delete(todo.id);
      }

      persistTodos();
      scheduleTodoResort();
    });
    tdStatus.appendChild(statusBtn);

    // 2. Priority Cycle Pill (None -> P0 -> P1 -> P2 -> Some Day -> None)
    const tdPriority = document.createElement("td");
    const prioOrder = ["none", "P0", "P1", "P2", "someday"];
    const prioLabels = { none: "None", P0: "P0", P1: "P1", P2: "P2", someday: "Some Day" };
    const curPrio = prioOrder.includes(todo.priority) ? todo.priority : "none";
    const prioBtn = document.createElement("button");
    prioBtn.type = "button";
    prioBtn.className = "cycle-pill priority-cycle";
    prioBtn.dataset.priority = curPrio;
    prioBtn.textContent = prioLabels[curPrio];
    prioBtn.title = "Click to cycle priority";
    prioBtn.addEventListener("click", () => {
      const current = prioOrder.includes(todo.priority) ? todo.priority : "none";
      const next = prioOrder[(prioOrder.indexOf(current) + 1) % prioOrder.length];
      todo.priority = next;
      todo.updatedAt = new Date().toISOString();
      prioBtn.dataset.priority = next;
      prioBtn.textContent = prioLabels[next];
      persistTodos();
      scheduleTodoResort();
    });
    tdPriority.appendChild(prioBtn);

    // 3. Star Toggle
    const tdStar = document.createElement("td");
    tdStar.style.textAlign = "center";
    const starBtn = document.createElement("button");
    starBtn.type = "button";
    starBtn.className = "star-toggle" + (todo.starred ? " is-starred" : "");
    starBtn.textContent = todo.starred ? "★" : "☆";
    starBtn.title = todo.starred ? "Remove emphasis" : "Emphasize";
    starBtn.addEventListener("click", () => {
      todo.starred = !todo.starred;
      todo.updatedAt = new Date().toISOString();
      starBtn.classList.toggle("is-starred", todo.starred);
      starBtn.textContent = todo.starred ? "★" : "☆";
      starBtn.title = todo.starred ? "Remove emphasis" : "Emphasize";
      persistTodos();
      scheduleTodoResort();
    });
    tdStar.appendChild(starBtn);

    // 4. To-Do Rich Text Editor
    const tdTodo = document.createElement("td");
    const wrap = document.createElement("div");
    wrap.className = "todo-editor-wrap";

    const editor = document.createElement("div");
    editor.className = "todo-editor";
    editor.contentEditable = "true";
    editor.dataset.placeholder = "Describe the to-do...";
    editor.innerHTML = sanitizeTodoHtml(todo.html || "");

    attachRichTextBehaviors(editor, () => {
      todo.html = sanitizeTodoHtml(editor.innerHTML);
      todo.updatedAt = new Date().toISOString();
      persistTodos();
    });

    wrap.appendChild(editor);
    if (todo.sourceNoteId) {
      const liveNote = store.notesState.notes.find((n) => n.id === todo.sourceNoteId);
      const noteTitle = liveNote ? liveNote.title : (todo.sourceNoteTitle || "Meeting");
      const noteDate = liveNote ? liveNote.date : (todo.sourceNoteDate || "");
      const srcBtn = document.createElement("button");
      srcBtn.type = "button";
      srcBtn.className = "todo-source-link";
      srcBtn.textContent = `↳ ${noteTitle}${noteDate ? ` (${noteDate})` : ""}`;
      srcBtn.title = "Jump to source meeting note";
      srcBtn.addEventListener("click", () => openNoteByIdHandler?.(todo.sourceNoteId));
      wrap.appendChild(srcBtn);
    }
    tdTodo.appendChild(wrap);

    // 5. Target Date
    const tdDate = document.createElement("td");
    tdDate.className = "col-date-cell";
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.className = "todo-date-input";
    dateInput.value = todo.targetDate || "";
    applyTodoDateTheme(dateInput, dateInput.value);
    dateInput.addEventListener("change", () => {
      todo.targetDate = dateInput.value;
      applyTodoDateTheme(dateInput, dateInput.value);
      todo.updatedAt = new Date().toISOString();
      persistTodos();
      scheduleTodoResort();
    });
    tdDate.appendChild(dateInput);

    // 6. Blocked / Waiting Toggle
    const tdBlocked = document.createElement("td");
    const blkBtn = document.createElement("button");
    blkBtn.type = "button";
    blkBtn.className = "blocked-toggle" + (todo.blocked ? " is-blocked" : "");
    blkBtn.textContent = todo.blocked ? "Yes" : "No";
    blkBtn.addEventListener("click", () => {
      todo.blocked = !todo.blocked;
      blkBtn.classList.toggle("is-blocked", todo.blocked);
      blkBtn.textContent = todo.blocked ? "Yes" : "No";
      todo.updatedAt = new Date().toISOString();
      persistTodos();
    });
    tdBlocked.appendChild(blkBtn);

    // 7. Requestor
    const tdReq = document.createElement("td");
    const reqInput = document.createElement("input");
    reqInput.type = "text";
    reqInput.className = "todo-requestor-input";
    reqInput.placeholder = "...";
    reqInput.value = todo.requestor || "";
    reqInput.addEventListener("input", () => {
      todo.requestor = reqInput.value;
      todo.updatedAt = new Date().toISOString();
      persistTodos();
    });
    tdReq.appendChild(reqInput);

    // 8. Delete Row
    const tdActions = document.createElement("td");
    tdActions.style.textAlign = "center";
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-xs btn-danger-ghost";
    delBtn.textContent = "✕";
    delBtn.title = "Delete to-do";
    delBtn.addEventListener("click", () => {
      const label = stripHtml(todo.html || "").trim().slice(0, 60) || "this to-do";
      openConfirmDeleteModal({
        title: "Delete To-Do",
        message: `Delete "${label}"? This cannot be undone.`,
        onConfirm: () => {
          clearPendingTodoResort();
          store.todosState.todos = store.todosState.todos.filter((t) => t.id !== todo.id);
          persistTodos();
          renderTodos();
        },
      });
    });
    tdActions.appendChild(delBtn);

    tr.appendChild(tdStatus);
    tr.appendChild(tdPriority);
    tr.appendChild(tdStar);
    tr.appendChild(tdTodo);
    tr.appendChild(tdDate);
    tr.appendChild(tdBlocked);
    tr.appendChild(tdReq);
    tr.appendChild(tdActions);
    if (todo.id === pinnedNewTodoId) {
      tr.addEventListener("focusout", (e) => {
        if (pinnedNewTodoId !== todo.id) return;
        if (e.relatedTarget && tr.contains(e.relatedTarget)) return;
        if (!ui.todoSortTimer) {
          pinnedNewTodoId = null;
          renderTodos();
        }
      });
    }
    els.todosTbody.appendChild(tr);

    if (focusTodoId && todo.id === focusTodoId) {
      editor.focus();
    }
  });
}

export function bindTodoEvents() {
  els.todoStatusBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      clearPendingTodoResort();
      ui.todoStatusFilter = btn.dataset.todoStatus;
      els.todoStatusBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderTodos();
    });
  });

  els.todoSortBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.todoSort === ui.todoSortMode);
    btn.addEventListener("click", () => {
      clearPendingTodoResort();
      ui.todoSortMode = btn.dataset.todoSort === "urgency" ? "urgency" : "importance";
      els.todoSortBtns.forEach((b) => b.classList.toggle("active", b === btn));
      saveViewPrefs();
      renderTodos();
    });
  });
}
