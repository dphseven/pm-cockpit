/* PM Cockpit — Pure HTML/JS/CSS Operating Plane (No build step required) */

(function () {
  const STORAGE_KEY = "pm_cockpit_intent_v1";
  const TODOS_STORAGE_KEY = "pm_cockpit_todos_v1";
  const THEME_KEY = "pm_cockpit_theme";
  const VIEW_KEY = "pm_cockpit_active_view";

  const SAMPLE_DATA = {
    operatingFocus: "Ship Q4 Self-Serve Billing v2 & unblock platform security sign-off",
    intents: [
      {
        id: "int-1",
        title: "Unblock Billing API v2 Security & Legal Sign-off",
        start: "Nov",
        end: "Q4",
        status: "blocked",
        team: "Billing Core",
        engLead: "Alex Chen",
        why: "Needed before enterprise beta customers can migrate off legacy invoicing.",
        waitingOn: "@security-arch to confirm token retention policy in #sec-reviews",
        docs: [
          { id: "doc-1", name: "Billing v2 Security RFC", url: "https://docs.google.com" },
          { id: "doc-2", name: "Data Retention One-Pager", url: "https://docs.google.com" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-2",
        title: "Finalize Q4 Platform Reliability Narrative for VP Review",
        start: "Nov 26",
        end: "Q4",
        status: "at-risk",
        team: "Platform SRE",
        engLead: "Maya Patel",
        why: "Aligns 3 backend teams on shared latency SLOs before Friday's product review.",
        waitingOn: "@eng-leads to drop p99 baseline numbers in the Slides deck",
        docs: [
          { id: "doc-3", name: "Q4 Reliability Review Slides", url: "https://slides.google.com" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-3",
        title: "Self-Serve Workspace Provisioning (Zero-Touch Onboarding)",
        start: "Q4",
        end: "Q4",
        status: "on-track",
        team: "Growth Pod",
        engLead: "Jordan Lee",
        why: "Cuts enterprise pilot setup from 5 days of TAM time to < 10 minutes.",
        waitingOn: "Design review of empty-state Lucid flow on Wednesday",
        docs: [
          { id: "doc-4", name: "Onboarding Flow (Lucid)", url: "https://lucid.app" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-4",
        title: "Prep 1:1 talking points on Q1 headcount trade-offs",
        start: "Q4",
        end: "Q1",
        status: "on-track",
        team: "Core Product",
        engLead: "",
        why: "Make sure PM + Eng priorities match before finance locks budgets.",
        waitingOn: "",
        docs: [],
        updatedAt: new Date().toISOString(),
      },
    ],
  };

  const SAMPLE_TODOS = [
    {
      id: "todo-1",
      status: "doing",
      priority: "P0",
      starred: true,
      html: "Follow up with <b>@security-arch</b> on <a href=\"https://docs.google.com\" target=\"_blank\" rel=\"noopener noreferrer\">token retention RFC</a>",
      targetDate: "2026-11-28",
      blocked: true,
      requestor: "VP Product",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "todo-2",
      status: "todo",
      priority: "P1",
      starred: false,
      html: "Review <i>p99 latency</i> numbers before Friday's product review",
      targetDate: "2026-12-01",
      blocked: false,
      requestor: "Platform SRE",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "todo-3",
      status: "todo",
      priority: "none",
      starred: false,
      html: "Draft Q1 headcount trade-off notes for 1:1",
      targetDate: "",
      blocked: false,
      requestor: "",
      updatedAt: new Date().toISOString(),
    },
  ];

  let state = loadState();
  let todosState = loadTodos();
  let ui = {
    activeView: "intent",
    horizonFilter: "all",
    statusFilter: "all",
    todoStatusFilter: "all",
    todoPriorityFilter: "all",
    searchQuery: "",
    selectedId: state.intents[0] ? state.intents[0].id : null,
    draftDocs: [],
    saveTimer: null,
    saveFeedbackTimer: null,
    dirHandle: null,
  };

  // DOM Elements
  const els = {
    todayDate: document.getElementById("today-date"),
    navItems: document.querySelectorAll(".nav-item"),
    viewSections: document.querySelectorAll(".view-section"),
    viewTitle: document.getElementById("view-title"),
    navIntentCount: document.getElementById("nav-intent-count"),
    navTodosCount: document.getElementById("nav-todos-count"),
    btnNewPrimary: document.getElementById("btn-new-intent"),
    focusInput: document.getElementById("operating-focus-input"),
    searchInput: document.getElementById("intent-search"),
    horizonBtns: document.querySelectorAll("#horizon-filters .seg-btn"),
    statusBtns: document.querySelectorAll("#status-filters .pill"),
    intentList: document.getElementById("intent-list"),
    todoStatusBtns: document.querySelectorAll("#todo-status-filters .seg-btn"),
    todoPriorityBtns: document.querySelectorAll("#todo-priority-filters .pill[data-todo-priority]"),
    todosTbody: document.getElementById("todos-tbody"),
    inspectorEmpty: document.getElementById("inspector-empty"),
    inspectorForm: document.getElementById("inspector-form"),
    inspectorModeLabel: document.getElementById("inspector-mode-label"),
    fieldId: document.getElementById("field-id"),
    fieldTitle: document.getElementById("field-title"),
    fieldStart: document.getElementById("field-start"),
    fieldEnd: document.getElementById("field-end"),
    fieldStatus: document.getElementById("field-status"),
    fieldTeam: document.getElementById("field-team"),
    fieldEngLead: document.getElementById("field-eng-lead"),
    fieldWhy: document.getElementById("field-why"),
    fieldWaiting: document.getElementById("field-waiting"),
    fieldDocsList: document.getElementById("field-docs-list"),
    saveFeedback: document.getElementById("save-feedback"),
    storageModeLabel: document.getElementById("storage-mode-label"),
    storageHint: document.getElementById("storage-hint"),
    fileImportInput: document.getElementById("file-import-input"),
    jsonModal: document.getElementById("json-modal"),
    rawJsonTextarea: document.getElementById("raw-json-textarea"),
    rawJsonError: document.getElementById("raw-json-error"),
    cmdModal: document.getElementById("cmd-modal"),
    cmdInput: document.getElementById("cmd-input"),
    cmdList: document.getElementById("cmd-list"),
  };

  init();

  function init() {
    applySavedTheme();
    renderDate();
    renderQuarterFilters();
    bindEvents();
    render();
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView && ["intent", "todos", "notes"].includes(savedView)) {
      switchView(savedView);
    }
  }

  function getRollingQuarters() {
    const currentQ = Math.floor(new Date().getMonth() / 3);
    return [0, 1, 2, 3].map((offset) => ((currentQ + offset) % 4) + 1);
  }

  function renderQuarterFilters() {
    const container = document.getElementById("horizon-filters");
    if (!container) return;
    const quarters = getRollingQuarters();
    container.innerHTML = `<button class="seg-btn active" data-horizon="all">All</button>` +
      quarters.map((q) => `<button class="seg-btn" data-horizon="q${q}">Q${q}</button>`).join("");
    els.horizonBtns = container.querySelectorAll(".seg-btn");
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.intents)) {
          return {
            operatingFocus: parsed.operatingFocus || "",
            intents: parsed.intents,
          };
        }
      }
    } catch (err) {
      console.warn("Could not parse localStorage state, using sample data.", err);
    }
    return structuredClone(SAMPLE_DATA);
  }

  async function persistState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state, null, 2));
    if (ui.dirHandle) {
      try {
        const fileHandle = await ui.dirHandle.getFileHandle("intent.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(state, null, 2));
        await writable.close();
      } catch (err) {
        console.warn("Folder sync write failed:", err);
      }
    }
  }

  function renderDate() {
    const now = new Date();
    els.todayDate.textContent = now.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }

  function bindEvents() {
    // Navigation
    els.navItems.forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Operating focus
    els.focusInput.addEventListener("input", () => {
      state.operatingFocus = els.focusInput.value;
      persistState();
    });

    // Filters & Search
    els.searchInput.addEventListener("input", () => {
      ui.searchQuery = els.searchInput.value.trim().toLowerCase();
      if (ui.activeView === "todos") {
        renderTodos();
      } else {
        renderIntentList();
      }
    });

    els.todoStatusBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.todoStatusFilter = btn.dataset.todoStatus;
        els.todoStatusBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderTodos();
      });
    });

    els.todoPriorityBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.todoPriorityFilter = btn.dataset.todoPriority;
        els.todoPriorityBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderTodos();
      });
    });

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

    // Inspector & CRUD
    els.btnNewPrimary.addEventListener("click", () => {
      if (ui.activeView === "todos") {
        addTodo();
      } else {
        startNewIntent();
      }
    });
    document.getElementById("btn-add-doc").addEventListener("click", addDraftDoc);
    document.getElementById("btn-close-inspector").addEventListener("click", () => {
      ui.selectedId = null;
      render();
    });
    document.getElementById("btn-delete-intent").addEventListener("click", deleteSelectedIntent);
    document.getElementById("btn-seed-sample").addEventListener("click", () => {
      state = structuredClone(SAMPLE_DATA);
      ui.selectedId = state.intents[0].id;
      persistState();
      render();
    });

    els.inspectorForm.addEventListener("input", () => scheduleIntentSave(false));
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
    window.addEventListener("beforeunload", flushPendingIntentSave);

    // JSON Modal & Folder Sync
    document.getElementById("btn-close-json-modal").addEventListener("click", () => els.jsonModal.classList.add("hidden"));
    document.getElementById("btn-copy-raw-json").addEventListener("click", () => {
      navigator.clipboard?.writeText(els.rawJsonTextarea.value);
    });
    document.getElementById("btn-apply-raw-json").addEventListener("click", applyRawJson);

    document.getElementById("btn-connect-folder").addEventListener("click", connectLocalFolder);

    // Theme & Command Palette
    document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);
    document.getElementById("btn-cmd-palette").addEventListener("click", openCmdPalette);

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === "Escape") {
        els.jsonModal.classList.add("hidden");
        els.cmdModal.classList.add("hidden");
      }
    });

    els.cmdModal.addEventListener("click", (e) => {
      if (e.target === els.cmdModal) els.cmdModal.classList.add("hidden");
    });
    els.jsonModal.addEventListener("click", (e) => {
      if (e.target === els.jsonModal) els.jsonModal.classList.add("hidden");
    });
    els.cmdInput.addEventListener("input", renderCmdList);
  }

  function switchView(viewName) {
    flushPendingIntentSave();
    ui.activeView = viewName;
    localStorage.setItem(VIEW_KEY, viewName);
    els.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    els.viewSections.forEach((s) => s.classList.toggle("active", s.id === `view-${viewName}`));
    const labels = { intent: "Intent", todos: "To-Dos", notes: "Notes" };
    els.viewTitle.textContent = labels[viewName] || "Cockpit";

    if (viewName === "todos") {
      els.btnNewPrimary.textContent = "+ New To-Do";
      els.btnNewPrimary.classList.remove("hidden");
      els.searchInput.placeholder = "Filter to-dos, requestor, priority...";
      renderTodos();
    } else if (viewName === "intent") {
      els.btnNewPrimary.textContent = "+ New Intent";
      els.btnNewPrimary.classList.remove("hidden");
      els.searchInput.placeholder = "Filter intents, docs, next actions...";
      renderIntentList();
    } else {
      els.btnNewPrimary.classList.add("hidden");
      els.searchInput.placeholder = "Filter...";
    }
  }

  function render() {
    els.focusInput.value = state.operatingFocus || "";
    els.navIntentCount.textContent = state.intents.filter((i) => i.status !== "done").length;
    if (els.navTodosCount) {
      els.navTodosCount.textContent = todosState.todos.filter((t) => t.status !== "done").length;
    }
    renderIntentList();
    renderInspector();
    renderTodos();
  }

  function getFilteredIntents() {
    return state.intents.filter((item) => {
      if (ui.horizonFilter !== "all") {
        const spanText = [item.start, item.end, item.horizon].filter(Boolean).join(" ").toLowerCase();
        if (!spanText.includes(ui.horizonFilter)) return false;
      }
      if (ui.statusFilter !== "all" && item.status !== ui.statusFilter) return false;
      if (ui.searchQuery) {
        const hay = [
          item.title,
          item.team,
          item.engLead,
          item.why,
          item.waitingOn,
          ...(item.docs || []).map((d) => d.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    }).sort((a, b) => {
      return compareSpanValues(a.start, b.start) || compareSpanValues(a.end, b.end);
    });
  }

  function compareSpanValues(aRaw, bRaw) {
    const a = (aRaw || "").trim();
    const b = (bRaw || "").trim();
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;

    const aTs = parseSpanTimestamp(a);
    const bTs = parseSpanTimestamp(b);
    if (aTs !== null && bTs !== null && aTs !== bTs) {
      return aTs - bTs;
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  }

  function parseSpanTimestamp(val) {
    const currentYear = new Date().getFullYear();

    // Quarter: e.g. "Q4", "Q1 2027", "2026 Q4"
    const qMatch = val.match(/\bQ([1-4])\b/i);
    if (qMatch) {
      const yMatch = val.match(/\b(20\d{2})\b/);
      const year = yMatch ? Number(yMatch[1]) : currentYear;
      const month = (Number(qMatch[1]) - 1) * 3;
      return new Date(year, month, 1).getTime();
    }

    // Month name (with optional day & year): e.g. "Nov", "Nov 26", "Dec 20, 2026"
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mMatch = val.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?(?:[,\s]+(20\d{2}))?\b/i);
    if (mMatch) {
      const monthIdx = months.indexOf(mMatch[1].toLowerCase());
      const day = mMatch[2] ? Number(mMatch[2]) : 1;
      const year = mMatch[3] ? Number(mMatch[3]) : currentYear;
      return new Date(year, monthIdx, day).getTime();
    }

    // Numeric dates: YYYY-MM-DD or MM/DD(/YYYY)
    const isoMatch = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoMatch) {
      return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])).getTime();
    }
    const slashMatch = val.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (slashMatch) {
      let year = slashMatch[3] ? Number(slashMatch[3]) : currentYear;
      if (year < 100) year += 2000;
      return new Date(year, Number(slashMatch[1]) - 1, Number(slashMatch[2])).getTime();
    }

    return null;
  }

  function renderIntentList() {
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
    items.forEach((item) => {
      const card = document.createElement("article");
      card.className = "intent-card" +
        (item.id === ui.selectedId ? " selected" : "") +
        (item.status === "done" ? " is-done" : "");

      const waitingHtml = item.waitingOn
        ? `<span class="waiting-on">→ ${escapeHtml(item.waitingOn)}</span>`
        : `<span class="muted">No next action</span>`;

      const spanLabel = formatSpan(item);

      card.innerHTML = `
        <div class="card-top">
          <h3 class="card-title">${escapeHtml(item.title)}</h3>
          <div class="card-badges">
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
        flushPendingIntentSave();
        ui.selectedId = item.id;
        renderIntentList();
        renderInspector();
      });

      els.intentList.appendChild(card);
    });
  }

  function renderInspector() {
    const item = state.intents.find((i) => i.id === ui.selectedId);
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
    els.fieldStatus.value = item.status || "on-track";
    els.fieldTeam.value = item.team || "";
    els.fieldEngLead.value = item.engLead || "";
    els.fieldWhy.value = item.why || "";
    els.fieldWaiting.value = item.waitingOn || "";
    ui.draftDocs = (item.docs || []).map((d, idx) => ({
      id: d.id || `doc-${idx}-${Date.now().toString(36)}`,
      name: d.name || "",
      url: d.url || "",
      editing: false,
    }));
    renderInspectorDocs();
    els.saveFeedback.classList.remove("is-saving");
    els.saveFeedback.textContent = "";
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
    const item = state.intents.find((i) => i.id === ui.selectedId);
    if (!item) return false;

    if (els.fieldTitle.value.trim() !== (item.title || "")) return true;
    if (els.fieldStart.value.trim() !== (item.start || "")) return true;
    if (els.fieldEnd.value.trim() !== (item.end || "")) return true;
    if (els.fieldStatus.value !== (item.status || "on-track")) return true;
    if (els.fieldTeam.value.trim() !== (item.team || "")) return true;
    if (els.fieldEngLead.value.trim() !== (item.engLead || "")) return true;
    if (els.fieldWhy.value.trim() !== (item.why || "")) return true;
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
      saveInspectorForm();
      return;
    }
    if (!isInspectorDirty()) return;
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

  function flushPendingIntentSave() {
    if (ui.saveTimer) {
      clearTimeout(ui.saveTimer);
      ui.saveTimer = null;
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
        editBtn.className = "btn btn-xs btn-ghost";
        editBtn.textContent = "Edit";
        editBtn.addEventListener("click", () => {
          doc.editing = true;
          renderInspectorDocs(index);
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

        row.appendChild(editBtn);
        row.appendChild(removeBtn);
        els.fieldDocsList.appendChild(row);
        return;
      }

      row.className = "doc-row";

      const inputs = document.createElement("div");
      inputs.className = "doc-inputs";

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.placeholder = "Display name (e.g. Google)";
      nameInput.value = doc.name;
      nameInput.addEventListener("input", () => {
        doc.name = nameInput.value;
      });

      const urlInput = document.createElement("input");
      urlInput.type = "url";
      urlInput.placeholder = "https://...";
      urlInput.value = doc.url;
      urlInput.addEventListener("input", () => {
        doc.url = urlInput.value;
      });

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "btn btn-xs btn-secondary";
      doneBtn.textContent = "Done";
      doneBtn.addEventListener("click", () => {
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

      inputs.appendChild(nameInput);
      inputs.appendChild(urlInput);
      row.appendChild(inputs);
      row.appendChild(doneBtn);
      row.appendChild(removeBtn);
      els.fieldDocsList.appendChild(row);

      if (index === focusIndex) {
        nameInput.focus();
      }
    });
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

  function isSafeUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  function startNewIntent() {
    flushPendingIntentSave();
    const defaultSpan = ui.horizonFilter === "all" ? "" : ui.horizonFilter.toUpperCase();
    const newItem = {
      id: "int-" + Date.now().toString(36),
      title: "New PM Intent",
      start: defaultSpan,
      end: defaultSpan,
      status: "on-track",
      team: "",
      engLead: "",
      why: "",
      waitingOn: "",
      docs: [],
      updatedAt: new Date().toISOString(),
    };
    state.intents.unshift(newItem);
    ui.selectedId = newItem.id;
    persistState();
    render();
    els.fieldTitle.focus();
    els.fieldTitle.select();
  }

  function saveInspectorForm() {
    const id = els.fieldId.value;
    const item = state.intents.find((i) => i.id === id);
    if (!item) return;

    item.title = els.fieldTitle.value.trim() || "Untitled Intent";
    item.start = els.fieldStart.value.trim();
    item.end = els.fieldEnd.value.trim();
    item.status = els.fieldStatus.value;
    item.team = els.fieldTeam.value.trim();
    item.engLead = els.fieldEngLead.value.trim();
    item.why = els.fieldWhy.value.trim();
    item.waitingOn = els.fieldWaiting.value.trim();
    item.docs = ui.draftDocs
      .map((d) => ({
        id: d.id,
        name: d.name.trim(),
        url: d.url.trim(),
      }))
      .filter((d) => d.name || d.url);
    delete item.targetDate;
    delete item.horizon;
    delete item.stakeholders;
    item.updatedAt = new Date().toISOString();

    persistState();
    els.navIntentCount.textContent = state.intents.filter((i) => i.status !== "done").length;
    renderIntentList();
    els.saveFeedback.classList.remove("is-saving");
    els.saveFeedback.textContent = "Saved ✓";
    if (ui.saveFeedbackTimer) clearTimeout(ui.saveFeedbackTimer);
    ui.saveFeedbackTimer = setTimeout(() => {
      els.saveFeedback.textContent = "";
    }, 1800);
  }

  function deleteSelectedIntent() {
    if (!ui.selectedId) return;
    state.intents = state.intents.filter((i) => i.id !== ui.selectedId);
    ui.selectedId = state.intents[0] ? state.intents[0].id : null;
    persistState();
    render();
  }

  function exportJsonFile() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "intent.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = normalizeImportedJson(JSON.parse(reader.result));
        state = parsed;
        ui.selectedId = state.intents[0] ? state.intents[0].id : null;
        persistState();
        render();
      } catch (err) {
        alert("Could not parse JSON file: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  // Accepts either { operatingFocus, intents: [...] } OR a plain array of intents [...]
  function normalizeImportedJson(parsed) {
    if (Array.isArray(parsed)) {
      return {
        operatingFocus: state.operatingFocus || "",
        intents: parsed.map((item, idx) => ({
          id: item.id || `int-${idx}-${Date.now().toString(36)}`,
          title: item.title || item.name || "Untitled Intent",
          start: item.start || "",
          end: item.end || "",
          status: item.status || "on-track",
          team: item.team || "",
          engLead: item.engLead || "",
          why: item.why || item.description || "",
          waitingOn: item.waitingOn || "",
          docs: Array.isArray(item.docs)
            ? item.docs.map((d, dIdx) => ({
                id: d.id || `doc-${idx}-${dIdx}-${Date.now().toString(36)}`,
                name: d.name || "",
                url: d.url || "",
              }))
            : [],
          updatedAt: item.updatedAt || new Date().toISOString(),
        })),
      };
    }
    if (parsed && Array.isArray(parsed.intents)) {
      return {
        operatingFocus: parsed.operatingFocus || "",
        intents: parsed.intents,
      };
    }
    throw new Error("Expected an array or an object with an 'intents' array.");
  }

  function openRawJsonModal() {
    els.rawJsonError.textContent = "";
    els.rawJsonTextarea.value = JSON.stringify(state, null, 2);
    els.jsonModal.classList.remove("hidden");
  }

  function applyRawJson() {
    try {
      const parsed = normalizeImportedJson(JSON.parse(els.rawJsonTextarea.value));
      state = parsed;
      ui.selectedId = state.intents[0] ? state.intents[0].id : null;
      persistState();
      render();
      els.jsonModal.classList.add("hidden");
    } catch (err) {
      els.rawJsonError.textContent = err.message;
    }
  }

  async function connectLocalFolder() {
    if (!window.showDirectoryPicker) {
      alert(
        "Folder sync requires Chromium's File System Access API (and usually http://localhost or https://). " +
        "On file://, use Import JSON / Export JSON or Raw {}."
      );
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite" });
      ui.dirHandle = handle;
      const btn = document.getElementById("btn-connect-folder");
      if (btn) {
        btn.textContent = `Folder: ${handle.name} ✓`;
      }

      try {
        const fileHandle = await handle.getFileHandle("intent.json");
        const file = await fileHandle.getFile();
        const text = await file.text();
        if (text.trim()) {
          state = normalizeImportedJson(JSON.parse(text));
          ui.selectedId = state.intents[0] ? state.intents[0].id : null;
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state, null, 2));
          render();
        }
      } catch {
        // intent.json doesn't exist yet in that folder — write current state
        await persistState();
      }

      try {
        const todoHandle = await handle.getFileHandle("todos.json");
        const todoFile = await todoHandle.getFile();
        const todoText = await todoFile.text();
        if (todoText.trim()) {
          const parsed = JSON.parse(todoText);
          if (parsed && Array.isArray(parsed.todos)) {
            todosState = { todos: parsed.todos };
            localStorage.setItem(TODOS_STORAGE_KEY, JSON.stringify(todosState, null, 2));
            render();
          }
        }
      } catch {
        await persistTodos();
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        alert("Folder sync error: " + err.message);
      }
    }
  }

  // Command Palette
  const COMMANDS = [
    { label: "New Intent", shortcut: "Create", action: () => startNewIntent() },
    ...getRollingQuarters().map((q) => ({
      label: `Filter: Q${q}`,
      shortcut: "Horizon",
      action: () => clickHorizon(`q${q}`),
    })),
    { label: "Filter: All Horizons", shortcut: "Horizon", action: () => clickHorizon("all") },
    { label: "Export intent.json", shortcut: "JSON", action: () => exportJsonFile() },
    { label: "View / Edit Raw JSON", shortcut: "JSON", action: () => openRawJsonModal() },
    { label: "Toggle Dark / Light Theme", shortcut: "UI", action: () => toggleTheme() },
  ];

  function clickHorizon(h) {
    const btn = document.querySelector(`#horizon-filters .seg-btn[data-horizon="${h}"]`);
    if (btn) btn.click();
  }

  function openCmdPalette() {
    els.cmdModal.classList.remove("hidden");
    els.cmdInput.value = "";
    renderCmdList();
    els.cmdInput.focus();
  }

  function renderCmdList() {
    const q = els.cmdInput.value.trim().toLowerCase();
    const matches = COMMANDS.filter((c) => c.label.toLowerCase().includes(q));
    els.cmdList.innerHTML = "";
    matches.forEach((cmd) => {
      const li = document.createElement("li");
      li.className = "cmd-item";
      li.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="cmd-shortcut">${escapeHtml(cmd.shortcut)}</span>`;
      li.addEventListener("click", () => {
        els.cmdModal.classList.add("hidden");
        cmd.action();
      });
      els.cmdList.appendChild(li);
    });
  }

  // Theme
  function applySavedTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", saved);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  // =========================================================================
  // TO-DOS PLANE (todos.json)
  // =========================================================================

  function loadTodos() {
    try {
      const raw = localStorage.getItem(TODOS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.todos)) {
          return { todos: parsed.todos };
        }
      }
    } catch (err) {
      console.warn("Could not parse todos localStorage, using sample data.", err);
    }
    return structuredClone({ todos: SAMPLE_TODOS });
  }

  async function persistTodos() {
    localStorage.setItem(TODOS_STORAGE_KEY, JSON.stringify(todosState, null, 2));
    if (els.navTodosCount) {
      els.navTodosCount.textContent = todosState.todos.filter((t) => t.status !== "done").length;
    }
    if (ui.dirHandle) {
      try {
        const fileHandle = await ui.dirHandle.getFileHandle("todos.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(todosState, null, 2));
        await writable.close();
      } catch (err) {
        console.warn("Folder sync write failed for todos.json:", err);
      }
    }
  }

  function getFilteredTodos() {
    return todosState.todos.filter((t) => {
      if (ui.todoStatusFilter !== "all" && t.status !== ui.todoStatusFilter) return false;
      if (ui.todoPriorityFilter !== "all" && (t.priority || "none") !== ui.todoPriorityFilter) return false;
      if (ui.searchQuery) {
        const plain = stripHtml(t.html || "");
        const hay = [plain, t.requestor, t.priority, t.status].join(" ").toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    }).sort((a, b) => {
      const sDiff = (b.starred ? 1 : 0) - (a.starred ? 1 : 0);
      if (sDiff !== 0) return sDiff;
      const rank = { P0: 4, P1: 3, P2: 2, someday: 1, none: 0 };
      return (rank[b.priority || "none"] ?? 0) - (rank[a.priority || "none"] ?? 0);
    });
  }

  function addTodo() {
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
    todosState.todos.unshift(newTodo);
    persistTodos();
    renderTodos(newTodo.id);
  }

  function renderTodos(focusTodoId = null) {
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
        const next = statusOrder[(statusOrder.indexOf(curStatus) + 1) % statusOrder.length];
        todo.status = next;
        todo.updatedAt = new Date().toISOString();
        persistTodos();
        renderTodos();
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
        const next = prioOrder[(prioOrder.indexOf(curPrio) + 1) % prioOrder.length];
        todo.priority = next;
        todo.updatedAt = new Date().toISOString();
        persistTodos();
        renderTodos();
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
        persistTodos();
        renderTodos();
      });
      tdStar.appendChild(starBtn);

      // 3. To-Do Rich Text Editor (multi-line, bold, italic, select+paste URL to link)
      const tdTodo = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "todo-editor-wrap";

      const editor = document.createElement("div");
      editor.className = "todo-editor";
      editor.contentEditable = "true";
      editor.dataset.placeholder = "Describe the to-do...";
      editor.innerHTML = sanitizeTodoHtml(todo.html || "");

      editor.addEventListener("input", () => {
        todo.html = sanitizeTodoHtml(editor.innerHTML);
        todo.updatedAt = new Date().toISOString();
        persistTodos();
      });

      editor.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
          e.preventDefault();
          document.execCommand("bold");
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
          e.preventDefault();
          document.execCommand("italic");
        } else if (e.key === " ") {
          const sel = window.getSelection();
          if (sel && sel.isCollapsed && sel.anchorNode && sel.anchorNode.nodeType === Node.TEXT_NODE) {
            const parentEl = sel.anchorNode.parentElement;
            if (parentEl && !parentEl.closest("li")) {
              const before = sel.anchorNode.textContent.slice(0, sel.anchorOffset);
              const lastNl = before.lastIndexOf("\n");
              const linePrefix = before.slice(lastNl + 1);

              if (linePrefix === "-" || linePrefix === "*" || linePrefix === "1.") {
                e.preventDefault();
                const delRange = document.createRange();
                delRange.setStart(sel.anchorNode, sel.anchorOffset - linePrefix.length);
                delRange.setEnd(sel.anchorNode, sel.anchorOffset);
                delRange.deleteContents();
                sel.removeAllRanges();
                sel.addRange(delRange);

                document.execCommand(linePrefix === "1." ? "insertOrderedList" : "insertUnorderedList");
                todo.html = sanitizeTodoHtml(editor.innerHTML);
                todo.updatedAt = new Date().toISOString();
                persistTodos();
              }
            }
          }
        }
      });

      // Select text + paste URL -> wrap selected text in a clickable link
      editor.addEventListener("paste", (e) => {
        const pasted = (e.clipboardData?.getData("text/plain") || "").trim();
        const selection = window.getSelection();
        if (isSafeUrl(pasted) && selection && !selection.isCollapsed && editor.contains(selection.anchorNode)) {
          e.preventDefault();
          const range = selection.getRangeAt(0);
          const anchor = document.createElement("a");
          anchor.href = pasted;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          anchor.title = `Ctrl+Click to open ${pasted}`;
          anchor.appendChild(range.extractContents());
          range.insertNode(anchor);
          selection.removeAllRanges();
          const after = document.createRange();
          after.setStartAfter(anchor);
          after.collapse(true);
          selection.addRange(after);

          todo.html = sanitizeTodoHtml(editor.innerHTML);
          todo.updatedAt = new Date().toISOString();
          persistTodos();
        }
      });

      // Ctrl/Cmd+Click link inside contenteditable to open
      editor.addEventListener("click", (e) => {
        const link = e.target.closest("a");
        if (link && (e.ctrlKey || e.metaKey) && isSafeUrl(link.href)) {
          e.preventDefault();
          window.open(link.href, "_blank", "noopener,noreferrer");
        }
      });

      wrap.appendChild(editor);
      tdTodo.appendChild(wrap);

      // 5. Target Date
      const tdDate = document.createElement("td");
      tdDate.className = "col-date-cell";
      const dateInput = document.createElement("input");
      dateInput.type = "date";
      dateInput.className = "todo-date-input" + (todo.targetDate ? "" : " is-empty");
      dateInput.value = todo.targetDate || "";
      dateInput.title = todo.targetDate ? "" : "Set target date";
      dateInput.addEventListener("change", () => {
        todo.targetDate = dateInput.value;
        dateInput.classList.toggle("is-empty", !dateInput.value);
        dateInput.title = dateInput.value ? "" : "Set target date";
        todo.updatedAt = new Date().toISOString();
        persistTodos();
      });
      tdDate.appendChild(dateInput);

      // 4. Blocked / Waiting Toggle (Yes / No)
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

      // 5. Requestor (optional text)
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

      // 6. Delete Row
      const tdActions = document.createElement("td");
      tdActions.style.textAlign = "center";
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-xs btn-danger-ghost";
      delBtn.textContent = "✕";
      delBtn.title = "Delete to-do";
      delBtn.addEventListener("click", () => {
        todosState.todos = todosState.todos.filter((t) => t.id !== todo.id);
        persistTodos();
        renderTodos();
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
      els.todosTbody.appendChild(tr);

      if (focusTodoId && todo.id === focusTodoId) {
        editor.focus();
      }
    });
  }

  function sanitizeTodoHtml(rawHtml) {
    const tmp = document.createElement("div");
    tmp.innerHTML = rawHtml;
    const allowedTags = new Set(["B", "STRONG", "I", "EM", "A", "BR", "DIV", "P", "UL", "OL", "LI"]);

    function walk(node) {
      Array.from(node.childNodes).forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) return;
        if (child.nodeType !== Node.ELEMENT_NODE) {
          child.remove();
          return;
        }
        if (!allowedTags.has(child.tagName)) {
          const text = document.createTextNode(child.textContent || "");
          child.replaceWith(text);
          return;
        }
        // Strip all attributes except safe href on <a>
        Array.from(child.attributes).forEach((attr) => {
          if (child.tagName === "A" && attr.name === "href") return;
          child.removeAttribute(attr.name);
        });
        if (child.tagName === "A") {
          const href = child.getAttribute("href") || "";
          if (!isSafeUrl(href)) {
            const text = document.createTextNode(child.textContent || "");
            child.replaceWith(text);
            return;
          }
          child.setAttribute("target", "_blank");
          child.setAttribute("rel", "noopener noreferrer");
          child.setAttribute("title", `Ctrl+Click to open ${href}`);
        }
        walk(child);
      });
    }

    walk(tmp);
    return tmp.innerHTML;
  }

  function stripHtml(html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    return tmp.textContent || "";
  }

  // Helpers
  function formatSpan(item) {
    if (item.start && item.end) {
      return item.start === item.end ? item.start : `${item.start} → ${item.end}`;
    }
    if (item.start || item.end) return item.start || item.end;
    if (item.horizon) return item.horizon.toUpperCase();
    return "";
  }

  function formatStatus(s) {
    return {
      "on-track": "On Track",
      "at-risk": "At Risk",
      blocked: "Blocked",
      paused: "Paused",
      done: "Done",
    }[s] || s;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
