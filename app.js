/* PM Cockpit — Pure HTML/JS/CSS Operating Plane (No build step required) */

(function () {
  const STORAGE_KEY = "pm_cockpit_intent_v1";
  const TODOS_STORAGE_KEY = "pm_cockpit_todos_v1";
  const NOTES_STORAGE_KEY = "pm_cockpit_notes_v1";
  const JIRA_STORAGE_KEY = "pm_cockpit_jira_v1";
  const PROFILE_STORAGE_KEY = "pm_cockpit_profile_v1";
  const THEME_KEY = "pm_cockpit_theme";
  const VIEW_KEY = "pm_cockpit_active_view";
  const PREFS_STORAGE_KEY = "pm_cockpit_prefs_v1";
  const FOLDER_EXPECTED_KEY = "pm_cockpit_folder_expected";
  const IDB_NAME = "pm_cockpit_db";
  const IDB_STORE = "handles";
  const IDB_MEDIA_STORE = "media";
  const IDB_FOLDER_KEY = "data_dir";
  const MEDIA_ASSETS_DIR = "assets";
  const mediaUrlCache = new Map();

  const SAMPLE_DATA = {
    operatingFocus: "",
    intents: [],
  };

  const SAMPLE_TODOS = [];

  function getLocalDateStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  const SAMPLE_NOTES = [];

  const SAMPLE_PI_EPICS = {
    current: [
      { key: "BILL-210", summary: "Usage-based metering & rating engine", priority: "Highest" },
      { key: "GROW-215", summary: "Zero-touch workspace provisioning flow", priority: "High" },
      { key: "PLAT-840", summary: "Multi-region API gateway failover", priority: "High" },
      { key: "CORE-152", summary: "SSO SAML metadata auto-rotation", priority: "High", status: "In Business Review" },
      { key: "BILL-224", summary: "Enterprise annual true-up invoicing", priority: "Medium" },
      { key: "PLAT-855", summary: "Webhook delivery observability dashboard", priority: "Medium" },
      { key: "GROW-231", summary: "Self-serve seat upgrade & proration", priority: "Medium" },
      { key: "CORE-164", summary: "Audit log streaming to S3 / Splunk", priority: "Medium" },
      { key: "PLAT-869", summary: "Rate-limiter v2 per-tenant quotas", priority: "Low" },
      { key: "GROW-244", summary: "In-app trial expiration nudges", priority: "Low" },
    ],
    next: [
      { key: "BILL-304", summary: "Automated enterprise dunning & retries", priority: "High" },
      { key: "CORE-188", summary: "Customer-managed encryption keys (CMEK)", priority: "High" },
      { key: "PLAT-910", summary: "GraphQL federation gateway rollout", priority: "Medium" },
      { key: "GROW-270", summary: "Team templates & workspace cloning", priority: "Medium" },
    ],
    other: [
      { key: "PLAT-712", summary: "Developer portal self-serve API keys", priority: "Medium" },
      { key: "GROW-179", summary: "In-app onboarding checklist & telemetry", priority: "Low" },
      { key: "CORE-121", summary: "Legacy v1 REST deprecation cleanup", priority: "Low" },
    ],
  };

  let state = loadState();
  let todosState = loadTodos();
  let notesState = loadNotes();
  let jiraState = loadJira();
  let profileState = loadProfile();
  let piCalendar = [];
  function loadViewPrefs() {
    const defaults = {
      intentCompact: false,
      intentGroupByProduct: false,
      roadmapCompressed: false,
      roadmapShowDone: true,
      roadmapGroupByProduct: false,
    };
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            intentCompact: typeof parsed.intentCompact === "boolean" ? parsed.intentCompact : defaults.intentCompact,
            intentGroupByProduct: typeof parsed.intentGroupByProduct === "boolean" ? parsed.intentGroupByProduct : defaults.intentGroupByProduct,
            roadmapCompressed: typeof parsed.roadmapCompressed === "boolean" ? parsed.roadmapCompressed : defaults.roadmapCompressed,
            roadmapShowDone: typeof parsed.roadmapShowDone === "boolean" ? parsed.roadmapShowDone : defaults.roadmapShowDone,
            roadmapGroupByProduct: typeof parsed.roadmapGroupByProduct === "boolean" ? parsed.roadmapGroupByProduct : defaults.roadmapGroupByProduct,
          };
        }
      }
    } catch {
      // Ignore malformed prefs
    }
    return defaults;
  }

  function saveViewPrefs() {
    try {
      localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          intentCompact: ui.intentCompact,
          intentGroupByProduct: ui.intentGroupByProduct,
          roadmapCompressed: ui.roadmapCompressed,
          roadmapShowDone: ui.roadmapShowDone,
          roadmapGroupByProduct: ui.roadmapGroupByProduct,
        })
      );
    } catch {
      // Ignore storage failures
    }
  }

  const initialViewPrefs = loadViewPrefs();

  let ui = {
    activeView: "intent",
    horizonFilter: "all",
    statusFilter: "all",
    todoStatusFilter: "all",
    todoPriorityFilter: "all",
    showDoneTodos: false,
    intentCompact: initialViewPrefs.intentCompact,
    intentGroupByProduct: initialViewPrefs.intentGroupByProduct,
    collapsedProducts: new Set(),
    pendingDoneIds: new Set(),
    pendingDoneTimers: {},
    roadmapSpan: "long-term",
    roadmapOffset: 0,
    roadmapCustomOpen: false,
    roadmapAddOpen: false,
    roadmapCustomMode: "pi",
    roadmapCustomPiStart: "",
    roadmapCustomPiEnd: "",
    roadmapCustomSprintStart: "",
    roadmapCustomSprintEnd: "",
    roadmapCustomMonthStart: "",
    roadmapCustomMonthEnd: "",
    roadmapCustomDateStart: getLocalDateStr(0),
    roadmapCustomDateEnd: getLocalDateStr(90),
    roadmapCompressed: initialViewPrefs.roadmapCompressed,
    roadmapShowDone: initialViewPrefs.roadmapShowDone,
    roadmapShowAllEpics: false,
    roadmapGroupByProduct: initialViewPrefs.roadmapGroupByProduct,
    roadmapExpandedIntents: new Set(),
    searchQuery: "",
    selectedId: state.intents[0] ? state.intents[0].id : null,
    selectedNoteId: notesState.notes.find((n) => n.date === getLocalDateStr(0))?.id || notesState.notes[0]?.id || null,
    notesStartOffset: 0,
    notesEndOffset: 0,
    notesSaveTimer: null,
    notesFeedbackTimer: null,
    dragNoteId: null,
    draftDocs: [],
    saveTimer: null,
    saveFeedbackTimer: null,
    dirHandle: null,
    folderBannerDismissed: false,
  };

  // DOM Elements
  const els = {
    todayDate: document.getElementById("today-date"),
    navItems: document.querySelectorAll(".nav-item"),
    viewSections: document.querySelectorAll(".view-section"),
    viewTitle: document.getElementById("view-title"),
    btnNewPrimary: document.getElementById("btn-new-intent"),
    btnImportMeetingsOpen: document.getElementById("btn-import-meetings-open"),
    importMeetingsModal: document.getElementById("import-meetings-modal"),
    focusInput: document.getElementById("operating-focus-input"),
    searchInput: document.getElementById("intent-search"),
    horizonBtns: document.querySelectorAll("#horizon-filters .seg-btn"),
    statusBtns: document.querySelectorAll("#status-filters .pill"),
    intentList: document.getElementById("intent-list"),
    todoStatusBtns: document.querySelectorAll("#todo-status-filters .seg-btn"),
    todoPriorityBtns: document.querySelectorAll("#todo-priority-filters .pill[data-todo-priority]"),
    todosTbody: document.getElementById("todos-tbody"),
    notesImportInput: document.getElementById("notes-import-input"),
    notesImportDate: document.getElementById("notes-import-date"),
    notesListPane: document.getElementById("notes-list-pane"),
    notesDaysContainer: document.getElementById("notes-days-container"),
    notesEditorEmpty: document.getElementById("notes-editor-empty"),
    notesEditorActive: document.getElementById("notes-editor-active"),
    noteTitleInput: document.getElementById("note-title-input"),
    noteDateBadge: document.getElementById("note-date-badge"),
    noteRescheduleDate: document.getElementById("note-reschedule-date"),
    notesSaveFeedback: document.getElementById("notes-save-feedback"),
    noteRichEditor: document.getElementById("note-rich-editor"),
    jiraSyncStatus: document.getElementById("jira-sync-status"),
    jiraBaseUrl: document.getElementById("jira-base-url"),
    jiraApiVersion: document.getElementById("jira-api-version"),
    jiraDefaultProject: document.getElementById("jira-default-project"),
    jiraJql: document.getElementById("jira-jql"),
    jiraEmail: document.getElementById("jira-email"),
    jiraToken: document.getElementById("jira-token"),
    jiraFetchError: document.getElementById("jira-fetch-error"),
    jiraFileInput: document.getElementById("jira-file-input"),
    inspectorEmpty: document.getElementById("inspector-empty"),
    inspectorForm: document.getElementById("inspector-form"),
    inspectorModeLabel: document.getElementById("inspector-mode-label"),
    fieldId: document.getElementById("field-id"),
    fieldTitle: document.getElementById("field-title"),
    fieldStart: document.getElementById("field-start"),
    fieldEnd: document.getElementById("field-end"),
    fieldStatus: document.getElementById("field-status"),
    fieldProduct: document.getElementById("field-product"),
    fieldTeam: document.getElementById("field-team"),
    fieldEngLead: document.getElementById("field-eng-lead"),
    fieldWhy: document.getElementById("field-why"),
    fieldWaiting: document.getElementById("field-waiting"),
    fieldDocsList: document.getElementById("field-docs-list"),
    saveFeedback: document.getElementById("save-feedback"),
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
    syncIntentControls();
    syncRoadmapControls();
    render();
    updateFolderBanner();
    tryAutoReconnectFolder();
    loadPiCalendar();
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView && ["intent", "roadmap", "todos", "notes", "jira", "settings"].includes(savedView)) {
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
      } else if (ui.activeView === "notes") {
        renderNotesList();
        highlightNoteEditorMatches(true);
      } else if (ui.activeView === "jira") {
        renderJira();
      } else if (ui.activeView === "roadmap") {
        renderRoadmap();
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

    document.querySelectorAll("[data-pref-key]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.prefKey;
        const val = btn.dataset.prefVal === "true";
        if (!key || !(key in ui)) return;
        ui[key] = val;
        saveViewPrefs();
        syncIntentControls();
        syncRoadmapControls();
        renderSettings();
        renderIntentList();
        renderRoadmap();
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

    // Inspector & CRUD
    els.btnNewPrimary.addEventListener("click", () => {
      if (ui.activeView === "todos") {
        addTodo();
      } else if (ui.activeView === "notes") {
        addMeetingNote();
      } else if (ui.activeView === "jira") {
        syncJiraNow();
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

    els.inspectorForm.addEventListener("input", () => {
      updateWhyCharCount();
      scheduleIntentSave(false);
    });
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
    window.addEventListener("beforeunload", () => {
      flushPendingIntentSave();
      flushPendingNoteSave();
    });

    document.getElementById("btn-toggle-done-todos")?.addEventListener("click", (e) => {
      ui.showDoneTodos = !ui.showDoneTodos;
      e.currentTarget.classList.toggle("active", ui.showDoneTodos);
      e.currentTarget.setAttribute("aria-pressed", ui.showDoneTodos ? "true" : "false");
      if (ui.showDoneTodos) {
        Object.values(ui.pendingDoneTimers).forEach((t) => clearTimeout(t));
        ui.pendingDoneTimers = {};
        ui.pendingDoneIds.clear();
      }
      renderTodos();
    });

    // Roadmap View Events
    document.querySelectorAll("#roadmap-tl-spans .seg-btn[data-span]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.span === "custom") {
          ui.roadmapCustomOpen = ui.roadmapSpan === "custom" ? !ui.roadmapCustomOpen : true;
        } else {
          ui.roadmapCustomOpen = false;
        }
        ui.roadmapSpan = btn.dataset.span;
        ui.roadmapOffset = 0;
        syncRoadmapControls();
        renderRoadmap();
      });
    });
    document.addEventListener("click", (e) => {
      if (ui.roadmapCustomOpen) {
        const anchor = document.getElementById("roadmap-custom-anchor");
        if (anchor && !anchor.contains(e.target)) {
          ui.roadmapCustomOpen = false;
          syncRoadmapControls();
        }
      }
      if (ui.roadmapAddOpen) {
        const addAnchor = document.getElementById("roadmap-add-anchor");
        if (addAnchor && !addAnchor.contains(e.target)) {
          ui.roadmapAddOpen = false;
          syncRoadmapControls();
        }
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (ui.roadmapCustomOpen || ui.roadmapAddOpen)) {
        ui.roadmapCustomOpen = false;
        ui.roadmapAddOpen = false;
        syncRoadmapControls();
      }
    });
    document.getElementById("btn-rm-add")?.addEventListener("click", () => {
      ui.roadmapAddOpen = !ui.roadmapAddOpen;
      if (ui.roadmapAddOpen) ui.roadmapCustomOpen = false;
      syncRoadmapControls();
      if (ui.roadmapAddOpen) {
        const form = document.getElementById("roadmap-add-popover");
        form?.reset();
        document.getElementById("rm-add-title")?.focus();
      }
    });
    document.getElementById("btn-rm-add-cancel")?.addEventListener("click", () => {
      ui.roadmapAddOpen = false;
      syncRoadmapControls();
    });
    ["rm-add-start", "rm-add-end"].forEach((id) => {
      const el = document.getElementById(id);
      el?.addEventListener("blur", () => {
        const refStart = id === "rm-add-end" ? (document.getElementById("rm-add-start")?.value || "") : "";
        const normalized = normalizeSpanInput(el.value, refStart);
        if (normalized !== el.value) el.value = normalized;
      });
    });
    const addPopoverForm = document.getElementById("roadmap-add-popover");
    addPopoverForm?.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        addPopoverForm.requestSubmit();
      }
    });
    addPopoverForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const titleEl = document.getElementById("rm-add-title");
      const startEl = document.getElementById("rm-add-start");
      const endEl = document.getElementById("rm-add-end");
      const whyEl = document.getElementById("rm-add-why");
      const title = (titleEl?.value || "").trim();
      if (!title) return;
      const normalizedStart = normalizeSpanInput(startEl?.value || "");
      const normalizedEnd = normalizeSpanInput(endEl?.value || "", normalizedStart);
      const newItem = {
        id: "int-" + Date.now().toString(36),
        title,
        start: normalizedStart,
        end: normalizedEnd,
        status: "not-started",
        team: (profileState.team || "").trim(),
        engLead: "",
        why: (whyEl?.value || "").trim(),
        waitingOn: "",
        docs: [],
        epics: [],
        updatedAt: new Date().toISOString(),
      };
      state.intents.unshift(newItem);
      ui.roadmapAddOpen = false;
      syncRoadmapControls();
      persistState();
      render();
    });
    document.getElementById("btn-rm-tl-prev")?.addEventListener("click", () => {
      if (ui.roadmapSpan === "custom") {
        shiftCustomRoadmap(-1);
      } else {
        ui.roadmapOffset -= 1;
      }
      renderRoadmap();
    });
    document.getElementById("btn-rm-tl-next")?.addEventListener("click", () => {
      if (ui.roadmapSpan === "custom") {
        shiftCustomRoadmap(1);
      } else {
        ui.roadmapOffset += 1;
      }
      renderRoadmap();
    });
    document.getElementById("btn-rm-tl-today")?.addEventListener("click", () => {
      if (ui.roadmapSpan === "custom") {
        resetCustomRoadmapToToday();
      } else {
        ui.roadmapOffset = 0;
      }
      renderRoadmap();
    });
    document.querySelectorAll("#roadmap-custom-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.roadmapCustomMode = btn.dataset.mode;
        syncRoadmapControls();
        renderRoadmap();
      });
    });
    document.getElementById("rm-custom-sel-start")?.addEventListener("change", (e) => {
      updateCustomSelectRange("start", e.target.value);
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("rm-custom-sel-end")?.addEventListener("change", (e) => {
      updateCustomSelectRange("end", e.target.value);
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("rm-custom-date-start")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      ui.roadmapCustomDateStart = e.target.value;
      if (ui.roadmapCustomDateEnd && ui.roadmapCustomDateStart > ui.roadmapCustomDateEnd) {
        ui.roadmapCustomDateEnd = ui.roadmapCustomDateStart;
      }
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("rm-custom-date-start")?.addEventListener("blur", (e) => {
      if (!e.target.value) {
        e.target.value = ui.roadmapCustomDateStart;
      }
    });
    document.getElementById("rm-custom-date-end")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      ui.roadmapCustomDateEnd = e.target.value;
      if (ui.roadmapCustomDateStart && ui.roadmapCustomDateEnd < ui.roadmapCustomDateStart) {
        ui.roadmapCustomDateStart = ui.roadmapCustomDateEnd;
      }
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("rm-custom-date-end")?.addEventListener("blur", (e) => {
      if (!e.target.value) {
        e.target.value = ui.roadmapCustomDateEnd;
      }
    });
    document.getElementById("btn-rm-tl-group-product")?.addEventListener("click", () => {
      ui.roadmapGroupByProduct = !ui.roadmapGroupByProduct;
      saveViewPrefs();
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("btn-rm-tl-epics")?.addEventListener("click", () => {
      ui.roadmapShowAllEpics = !ui.roadmapShowAllEpics;
      if (ui.roadmapShowAllEpics) {
        getRoadmapIntents().forEach((it) => {
          if (normalizeEpicsList(it.epics).length > 0) {
            ui.roadmapExpandedIntents.add(it.id);
          }
        });
      } else {
        ui.roadmapExpandedIntents.clear();
      }
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("btn-rm-tl-compressed")?.addEventListener("click", () => {
      ui.roadmapCompressed = !ui.roadmapCompressed;
      saveViewPrefs();
      syncRoadmapControls();
      renderRoadmap();
    });
    document.getElementById("btn-rm-tl-done")?.addEventListener("click", () => {
      ui.roadmapShowDone = !ui.roadmapShowDone;
      saveViewPrefs();
      syncRoadmapControls();
      renderRoadmap();
    });

    // Notes View Events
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
    document.getElementById("btn-notes-today")?.addEventListener("click", () => {
      ui.notesStartOffset = 0;
      ui.notesEndOffset = 0;
      renderNotesList();
      if (els.notesListPane) els.notesListPane.scrollTop = 0;
    });
    document.getElementById("btn-load-prev-day")?.addEventListener("click", () => {
      ui.notesStartOffset = stepNotesOffset(ui.notesStartOffset, -1);
      renderNotesList();
    });
    document.getElementById("btn-load-next-day")?.addEventListener("click", () => {
      ui.notesEndOffset = stepNotesOffset(ui.notesEndOffset, 1);
      renderNotesList();
    });
    els.notesListPane?.addEventListener("scroll", () => {
      const el = els.notesListPane;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 16) {
        ui.notesEndOffset = stepNotesOffset(ui.notesEndOffset, 1);
        renderNotesList();
      }
    });
    els.noteTitleInput?.addEventListener("input", () => scheduleNoteSave(false));
    document.getElementById("btn-delete-note")?.addEventListener("click", deleteSelectedNote);
    if (els.noteRichEditor) {
      attachRichTextBehaviors(els.noteRichEditor, () => scheduleNoteSave(false), { allowImages: true });
      attachNoteImageResizeOverlay(els.noteRichEditor, () => scheduleNoteSave(false));
    }
    const lightboxModal = document.getElementById("media-lightbox-modal");
    document.getElementById("btn-close-media-lightbox")?.addEventListener("click", closeMediaLightbox);
    lightboxModal?.addEventListener("click", (e) => {
      if (e.target === lightboxModal) closeMediaLightbox();
    });

    // Jira View Events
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
      openJiraCreateModal("Epic", { intentId: ui.selectedId });
    });
    document.addEventListener("click", (e) => {
      const pop = document.getElementById("epic-assign-popover");
      if (!pop || pop.classList.contains("hidden")) return;
      if (!pop.contains(e.target) && e.target.id !== "btn-assign-epic") {
        pop.classList.add("hidden");
      }
    });
    document.getElementById("btn-jira-create-story")?.addEventListener("click", () => openJiraCreateModal("Story"));
    document.getElementById("btn-jira-create-epic")?.addEventListener("click", () => openJiraCreateModal("Epic"));
    document.getElementById("btn-close-jira-create")?.addEventListener("click", () => {
      document.getElementById("jira-create-modal")?.classList.add("hidden");
    });
    document.getElementById("btn-cancel-jira-create")?.addEventListener("click", () => {
      document.getElementById("jira-create-modal")?.classList.add("hidden");
    });
    document.getElementById("jira-create-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "jira-create-modal") e.target.classList.add("hidden");
    });
    document.getElementById("jira-create-form")?.addEventListener("submit", submitJiraCreate);
    document.getElementById("btn-jira-update-epic")?.addEventListener("click", () => openJiraStatusModal("Epic"));
    document.getElementById("btn-jira-update-story")?.addEventListener("click", () => openJiraStatusModal("Story"));
    document.getElementById("btn-close-jira-epic-status")?.addEventListener("click", () => {
      document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
    });
    document.getElementById("btn-cancel-jira-epic-status")?.addEventListener("click", () => {
      document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
    });
    document.getElementById("jira-epic-status-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "jira-epic-status-modal") e.target.classList.add("hidden");
    });
    document.getElementById("jira-epic-status-form")?.addEventListener("submit", submitJiraEpicStatus);
    document.getElementById("btn-jira-cmd-export")?.addEventListener("click", () => downloadJson("jira.json", jiraState));
    document.getElementById("btn-export-intents")?.addEventListener("click", exportJsonFile);
    document.getElementById("btn-export-todos")?.addEventListener("click", () => downloadJson("todos.json", todosState));
    document.getElementById("btn-export-notes")?.addEventListener("click", () => downloadJson("notes.json", notesState));
    document.getElementById("btn-settings-raw-json")?.addEventListener("click", openRawJsonModal);
    document.getElementById("btn-jira-open-backlog")?.addEventListener("click", () => {
      const base = (jiraState.config?.baseUrl || "").replace(/\/+$/, "");
      if (!base) { openJiraSettings(); return; }
      const proj = (jiraState.config?.defaultProject || "").trim().toUpperCase();
      const jql = proj ? `project = ${proj} AND statusCategory != Done ORDER BY Rank ASC` : "statusCategory != Done ORDER BY Rank ASC";
      window.open(`${base}/issues/?jql=${encodeURIComponent(jql)}`, "_blank", "noopener,noreferrer");
    });
    document.getElementById("btn-jira-cmd-mock")?.addEventListener("click", loadThrowawayJiraMock);
    document.getElementById("btn-jira-cmd-clear")?.addEventListener("click", () => {
      jiraState.issues = [];
      jiraState.lastSyncedAt = "";
      jiraState.syncSource = "";
      persistJira();
      renderJira();
      if (els.jiraFetchError) els.jiraFetchError.textContent = "Cached issues cleared.";
    });
    [els.jiraBaseUrl, els.jiraApiVersion, els.jiraDefaultProject, els.jiraJql, els.jiraEmail, els.jiraToken].forEach((el) => {
      el?.addEventListener("change", saveJiraConfigFromInputs);
    });
    document.getElementById("btn-jira-fetch")?.addEventListener("click", fetchJiraDirect);
    document.getElementById("btn-jira-import-file")?.addEventListener("click", () => {
      els.jiraFileInput?.click();
    });
    els.jiraFileInput?.addEventListener("change", handleJiraFileImport);

    // JSON Modal & Folder Sync
    document.getElementById("btn-close-json-modal").addEventListener("click", () => els.jsonModal.classList.add("hidden"));
    document.getElementById("btn-copy-raw-json").addEventListener("click", () => {
      navigator.clipboard?.writeText(els.rawJsonTextarea.value);
    });
    document.getElementById("btn-apply-raw-json").addEventListener("click", applyRawJson);

    document.getElementById("btn-connect-folder").addEventListener("click", () => {
      if (ui.dirHandle) {
        switchView("settings");
        switchSettingsTab("data");
      } else {
        reconnectOrPickFolder();
      }
    });

    // Theme, Settings & Folder Banner
    document.querySelectorAll(".settings-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchSettingsTab(btn.dataset.settingsTab));
    });
    document.querySelectorAll("#settings-theme-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.themeChoice;
        if (next === "dark" || next === "light") {
          document.documentElement.setAttribute("data-theme", next);
          localStorage.setItem(THEME_KEY, next);
          renderSettings();
        }
      });
    });
    document.getElementById("btn-settings-connect-folder")?.addEventListener("click", connectLocalFolder);
    document.getElementById("btn-settings-forget-folder")?.addEventListener("click", forgetSavedFolder);
    const aboutTeamInput = document.getElementById("settings-about-team");
    aboutTeamInput?.addEventListener("input", () => {
      profileState.team = aboutTeamInput.value.trim();
      saveProfile();
      const statusEl = document.getElementById("settings-about-status");
      if (statusEl) {
        statusEl.textContent = "Saved ✓";
        clearTimeout(ui.aboutSaveTimer);
        ui.aboutSaveTimer = setTimeout(() => {
          statusEl.textContent = "";
        }, 1800);
      }
    });
    document.getElementById("btn-banner-reconnect")?.addEventListener("click", reconnectOrPickFolder);
    document.getElementById("btn-banner-dismiss")?.addEventListener("click", () => {
      ui.folderBannerDismissed = true;
      updateFolderBanner();
    });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === "Escape") {
        els.jsonModal.classList.add("hidden");
        els.cmdModal.classList.add("hidden");
        els.importMeetingsModal?.classList.add("hidden");
        els.jiraModal?.classList.add("hidden");
        document.getElementById("jira-create-modal")?.classList.add("hidden");
        closeMediaLightbox();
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
    flushPendingNoteSave();
    ui.activeView = viewName;
    localStorage.setItem(VIEW_KEY, viewName);
    els.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    els.viewSections.forEach((s) => s.classList.toggle("active", s.id === `view-${viewName}`));
    const labels = {
      intent: "Intent",
      roadmap: "Roadmap",
      todos: "To-Dos",
      notes: "Notes",
      jira: "Jira",
      settings: "Settings",
    };
    els.viewTitle.textContent = labels[viewName] || "Cockpit";
    const searchBox = els.searchInput?.closest(".search-box");
    if (viewName !== "notes") {
      unwrapNoteSearchHighlights();
    }

    if (viewName === "todos") {
      searchBox?.classList.remove("hidden");
      els.btnNewPrimary.textContent = "+ New To-Do";
      els.btnNewPrimary.classList.remove("hidden");
      els.btnImportMeetingsOpen?.classList.add("hidden");
      els.searchInput.placeholder = "Filter to-dos, requestor, priority...";
      renderTodos();
    } else if (viewName === "notes") {
      searchBox?.classList.remove("hidden");
      els.btnNewPrimary.textContent = "+ New Meeting";
      els.btnNewPrimary.classList.remove("hidden");
      els.btnImportMeetingsOpen?.classList.remove("hidden");
      els.searchInput.placeholder = "Filter notes & meetings...";
      renderNotesList();
      renderNoteEditor();
    } else if (viewName === "jira") {
      searchBox?.classList.remove("hidden");
      els.btnNewPrimary.textContent = "Sync Jira";
      els.btnNewPrimary.classList.remove("hidden");
      els.btnImportMeetingsOpen?.classList.add("hidden");
      els.searchInput.placeholder = "Filter Jira key, summary, assignee...";
      renderJira();
    } else if (viewName === "roadmap") {
      searchBox?.classList.remove("hidden");
      els.btnNewPrimary.classList.add("hidden");
      els.btnImportMeetingsOpen?.classList.add("hidden");
      els.searchInput.placeholder = "Filter roadmap by intent, team, lead...";
      syncRoadmapControls();
      renderRoadmap();
    } else if (viewName === "settings") {
      searchBox?.classList.add("hidden");
      els.btnNewPrimary.classList.add("hidden");
      els.btnImportMeetingsOpen?.classList.add("hidden");
      renderSettings();
    } else if (viewName === "intent") {
      searchBox?.classList.remove("hidden");
      els.btnNewPrimary.textContent = "+ New Intent";
      els.btnNewPrimary.classList.remove("hidden");
      els.btnImportMeetingsOpen?.classList.add("hidden");
      els.searchInput.placeholder = "Filter intents, docs, next actions...";
      renderIntentList();
      renderInspector();
    }
  }

  function render() {
    els.focusInput.value = state.operatingFocus || "";
    renderIntentList();
    renderInspector();
    if (ui.activeView === "roadmap") renderRoadmap();
    renderTodos();
    renderNotesList();
    renderNoteEditor();
    renderJira();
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
          item.product,
          item.engLead,
          item.why,
          item.waitingOn,
          ...(item.docs || []).map((d) => d.name),
          ...(item.epics || []).map((e) => `${e.key || e} ${e.summary || ""}`),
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

  function normalizeSpanInput(raw, refStartRaw = "") {
    const val = (raw || "").trim();
    if (!val) return "";

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentQ = Math.floor(currentMonth / 3) + 1;
    const refStartTs = refStartRaw ? parseSpanTimestamp(normalizeSpanInput(refStartRaw), false) : null;

    const bumpIfBeforeRef = (candidate, bumpFn) => {
      if (refStartTs === null) return candidate;
      const candTs = parseSpanTimestamp(candidate, true);
      if (candTs !== null && candTs < refStartTs) {
        return bumpFn(candidate);
      }
      return candidate;
    };

    // Ambiguous PI without year prefix: e.g. "PI 8" -> "PI 27.8"
    const piShortMatch = val.match(/^PI\s*([1-9])$/i);
    if (piShortMatch) {
      const piNum = Number(piShortMatch[1]);
      const curSprint = getCurrentSprint();
      let curPiYear = currentYear % 100;
      let curPiNum = 0;
      if (curSprint && curSprint.pi) {
        const parts = curSprint.pi.split(".");
        if (parts.length === 2) {
          curPiYear = Number(parts[0]);
          curPiNum = Number(parts[1]);
        }
      }
      const targetYear = piNum <= curPiNum ? curPiYear + 1 : curPiYear;
      return bumpIfBeforeRef(`PI ${targetYear}.${piNum}`, () => `PI ${targetYear + 1}.${piNum}`);
    }

    // Ambiguous quarter without year: e.g. "Q3" -> "Q3 2027"
    const qShortMatch = val.match(/^Q([1-4])$/i);
    if (qShortMatch) {
      const qNum = Number(qShortMatch[1]);
      const year = qNum < currentQ ? currentYear + 1 : currentYear;
      return bumpIfBeforeRef(`Q${qNum} ${year}`, () => `Q${qNum} ${year + 1}`);
    }

    // Ambiguous month (+ optional day) without year: e.g. "Nov 26" -> "Nov 26 2026"
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mShortMatch = val.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?$/i);
    if (mShortMatch) {
      const monthIdx = months.indexOf(mShortMatch[1].toLowerCase());
      const year = monthIdx < currentMonth ? currentYear + 1 : currentYear;
      const monthWord = mShortMatch[1].charAt(0).toUpperCase() + mShortMatch[1].slice(1).toLowerCase();
      const base = mShortMatch[2] ? `${monthWord} ${Number(mShortMatch[2])} ${year}` : `${monthWord} ${year}`;
      return bumpIfBeforeRef(base, () =>
        mShortMatch[2] ? `${monthWord} ${Number(mShortMatch[2])} ${year + 1}` : `${monthWord} ${year + 1}`
      );
    }

    // Ambiguous slash date without year: e.g. "9/26" -> "9/26/2027"
    const slashShortMatch = val.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (slashShortMatch) {
      const month = Number(slashShortMatch[1]);
      const day = Number(slashShortMatch[2]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const year = month - 1 < currentMonth ? currentYear + 1 : currentYear;
        return bumpIfBeforeRef(`${slashShortMatch[1]}/${slashShortMatch[2]}/${year}`, () =>
          `${slashShortMatch[1]}/${slashShortMatch[2]}/${year + 1}`
        );
      }
    }

    return val;
  }

  function parseSpanTimestamp(val, isEnd = false) {
    if (!val) return null;
    const currentYear = new Date().getFullYear();

    // PI: e.g. "PI 26.8" or "26.8"
    const piMatch = val.match(/\b(\d{2}\.[1-9])\b/);
    if (piMatch && piCalendar.length) {
      const matching = piCalendar.filter((s) => s.pi === piMatch[1]);
      if (matching.length) {
        const edge = isEnd ? matching[matching.length - 1].endDate : matching[0].startDate;
        return new Date(edge + "T00:00:00").getTime();
      }
    }

    // Quarter: e.g. "Q4", "Q1 2027", "2026 Q4"
    const qMatch = val.match(/\bQ([1-4])\b/i);
    if (qMatch) {
      const yMatch = val.match(/\b(20\d{2})\b/);
      const year = yMatch ? Number(yMatch[1]) : currentYear;
      const startMonth = (Number(qMatch[1]) - 1) * 3;
      return isEnd
        ? new Date(year, startMonth + 3, 0).getTime()
        : new Date(year, startMonth, 1).getTime();
    }

    // Month name (with optional day & year): e.g. "Nov", "Nov 26", "Dec 20, 2026"
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mMatch = val.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?(?:[,\s]+(20\d{2}))?\b/i);
    if (mMatch) {
      const monthIdx = months.indexOf(mMatch[1].toLowerCase());
      const year = mMatch[3] ? Number(mMatch[3]) : currentYear;
      if (mMatch[2]) {
        return new Date(year, monthIdx, Number(mMatch[2])).getTime();
      }
      return isEnd
        ? new Date(year, monthIdx + 1, 0).getTime()
        : new Date(year, monthIdx, 1).getTime();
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

  function groupItemsByProduct(items, getProduct) {
    const groupsMap = new Map();
    items.forEach((entry) => {
      const raw = (getProduct(entry) || "").trim();
      const key = raw.toLowerCase();
      if (!groupsMap.has(key)) {
        groupsMap.set(key, { label: raw || "Other / Ungrouped", key: key || "__ungrouped__", items: [] });
      }
      groupsMap.get(key).items.push(entry);
    });
    return Array.from(groupsMap.values()).sort((a, b) => {
      if (a.key === "__ungrouped__") return 1;
      if (b.key === "__ungrouped__") return -1;
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    });
  }

  function renderProductDatalist() {
    const dl = document.getElementById("product-datalist");
    if (!dl) return;
    const products = Array.from(
      new Set(state.intents.map((i) => (i.product || "").trim()).filter(Boolean))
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
      flushPendingIntentSave();
      ui.selectedId = item.id;
      renderIntentList();
      renderInspector();
    });

    return card;
  }

  function syncIntentControls() {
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

  function renderIntentList() {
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

  function updateWhyCharCount() {
    const countEl = document.getElementById("field-why-count");
    if (!countEl || !els.fieldWhy) return;
    const len = els.fieldWhy.value.trim().length;
    countEl.textContent = `${len} / 125`;
    countEl.classList.toggle("is-over", len > 125);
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
    els.fieldStatus.value = item.status || "not-started";
    if (els.fieldProduct) els.fieldProduct.value = item.product || "";
    renderProductDatalist();
    els.fieldTeam.value = item.team || "";
    els.fieldEngLead.value = item.engLead || "";
    els.fieldWhy.value = item.why || "";
    updateWhyCharCount();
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
    els.saveFeedback.classList.remove("is-saving");
    els.saveFeedback.textContent = "";
  }

  function normalizeEpicsList(epics) {
    const seen = new Set();
    const out = [];
    (epics || []).forEach((ep) => {
      const key = String(typeof ep === "string" ? ep : ep?.key || "").trim().toUpperCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const piFallback = typeof ep === "object" && ep?.pi ? String(ep.pi).trim() : "";
      const start = typeof ep === "object" && ep?.start ? String(ep.start).trim() : piFallback;
      const end = typeof ep === "object" && ep?.end ? String(ep.end).trim() : piFallback;
      out.push({
        key,
        summary: typeof ep === "object" && ep?.summary ? String(ep.summary).trim() : "",
        start,
        end,
      });
    });
    return out;
  }

  function getEpicOwnerMap() {
    const map = new Map();
    state.intents.forEach((intent) => {
      normalizeEpicsList(intent.epics).forEach((ep) => {
        if (!map.has(ep.key)) map.set(ep.key, intent);
      });
    });
    return map;
  }

  function assignEpicToIntent(intentId, epicObj) {
    const key = String(epicObj?.key || "").trim().toUpperCase();
    if (!key) return;
    const summary = (epicObj?.summary || "").trim();

    // Enforce 1 intent -> N epics: remove from any other parent intent first
    state.intents.forEach((intent) => {
      if (intent.id !== intentId && Array.isArray(intent.epics)) {
        const before = intent.epics.length;
        intent.epics = normalizeEpicsList(intent.epics).filter((e) => e.key !== key);
        if (intent.epics.length !== before) {
          intent.updatedAt = new Date().toISOString();
        }
      }
    });

    const target = state.intents.find((i) => i.id === intentId);
    if (!target) return;
    const list = normalizeEpicsList(target.epics);
    if (!list.some((e) => e.key === key)) {
      const live = jiraState.issues.find((i) => String(i.key || "").toUpperCase() === key);
      const start = String(epicObj?.start || live?.start || "").trim();
      const end = String(epicObj?.end || live?.end || start).trim();
      list.push({ key, summary, start, end });
    }
    target.epics = list;
    target.updatedAt = new Date().toISOString();

    persistState();
    renderIntentList();
    if (ui.selectedId === intentId) {
      renderInspectorEpics(target);
    }
  }

  function unlinkEpicFromIntent(intentId, epicKey) {
    const key = String(epicKey || "").trim().toUpperCase();
    const target = state.intents.find((i) => i.id === intentId);
    if (!target) return;
    target.epics = normalizeEpicsList(target.epics).filter((e) => e.key !== key);
    target.updatedAt = new Date().toISOString();
    persistState();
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
    const intent = state.intents.find((i) => i.id === intentId);
    if (!intent) return;
    const key = String(epicKey || "").trim().toUpperCase();
    const list = normalizeEpicsList(intent.epics);
    const ep = list.find((e) => e.key === key);
    if (!ep) return;
    const { start, end } = parseEpicSpanInput(rawSpan);
    ep.start = start;
    ep.end = end;
    intent.epics = list;
    persistState();
    if (ui.activeView === "roadmap") renderRoadmap();
  }

  function renderInspectorEpics(item) {
    const container = document.getElementById("field-epics-list");
    if (!container) return;
    const linked = normalizeEpicsList(item?.epics);
    if (!linked.length) {
      container.innerHTML = `<div class="docs-empty">No epics linked yet.</div>`;
      return;
    }

    const knownMap = new Map(getKnownEpics().map((ep) => [ep.key.toUpperCase(), ep]));
    const issueMap = new Map(jiraState.issues.map((i) => [i.key.toUpperCase(), i]));
    const baseUrl = (jiraState.config?.baseUrl || "").replace(/\/+$/, "");

    container.innerHTML = "";
    linked.forEach((ep) => {
      const live = issueMap.get(ep.key);
      const known = knownMap.get(ep.key);
      const summary = live?.summary || known?.summary || ep.summary || ep.key;
      const status = live?.status || known?.status || "";
      const cat = (live?.statusCategory || "").toLowerCase();
      const url = live?.url || (baseUrl ? `${baseUrl}/browse/${encodeURIComponent(ep.key)}` : "");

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
    const currentIntent = state.intents.find((i) => i.id === ui.selectedId);
    const alreadyLinked = new Set(normalizeEpicsList(currentIntent?.epics).map((e) => e.key));
    const ownerMap = getEpicOwnerMap();
    const q = query.trim().toLowerCase();

    const candidates = getKnownEpics()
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
    const item = state.intents.find((i) => i.id === ui.selectedId);
    if (!item) return false;

    if (els.fieldTitle.value.trim() !== (item.title || "")) return true;
    if (els.fieldStart.value.trim() !== (item.start || "")) return true;
    if (els.fieldEnd.value.trim() !== (item.end || "")) return true;
    if (els.fieldStatus.value !== (item.status || "not-started")) return true;
    if (els.fieldProduct && els.fieldProduct.value.trim() !== (item.product || "")) return true;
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
      urlInput.type = "url";
      urlInput.placeholder = "https://...";
      urlInput.value = doc.url;

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.placeholder = "Display name (e.g. PRD, Design Doc)";
      nameInput.value = doc.name;
      nameInput.addEventListener("input", () => {
        doc.name = nameInput.value;
      });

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
      status: "not-started",
      team: (profileState.team || "").trim(),
      engLead: "",
      why: "",
      waitingOn: "",
      docs: [],
      epics: [],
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
    if (els.fieldProduct) item.product = els.fieldProduct.value.trim();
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

  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportJsonFile() {
    downloadJson("intent.json", state);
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
          status: item.status || "not-started",
          product: item.product || "",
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

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
        if (!req.result.objectStoreNames.contains(IDB_MEDIA_STORE)) {
          req.result.createObjectStore(IDB_MEDIA_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveFolderHandle(handle) {
    try {
      const db = await openHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(handle, IDB_FOLDER_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore IndexedDB storage failures
    }
  }

  async function loadSavedFolderHandle() {
    try {
      const db = await openHandleDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(IDB_FOLDER_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function clearSavedFolderHandle() {
    try {
      const db = await openHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(IDB_FOLDER_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore IndexedDB cleanup failures
    }
  }

  // =========================================================================
  // NOTES MEDIA STORAGE (IndexedDB hot cache + Folder Sync assets/)
  // =========================================================================

  function openMediaLightbox(src, alt) {
    const modal = document.getElementById("media-lightbox-modal");
    const img = document.getElementById("media-lightbox-img");
    if (!modal || !img || !src) return;
    img.src = src;
    img.alt = alt || "Expanded note image";
    modal.classList.remove("hidden");
  }

  function closeMediaLightbox() {
    const modal = document.getElementById("media-lightbox-modal");
    const img = document.getElementById("media-lightbox-img");
    if (modal) modal.classList.add("hidden");
    if (img) img.removeAttribute("src");
  }

  function generateMediaId(ext) {
    const suffix = Math.random().toString(36).slice(2, 8);
    return `img_${Date.now().toString(36)}_${suffix}.${ext}`;
  }

  async function compressImageBlob(file) {
    const maxDim = 1600;
    try {
      const bitmap = await createImageBitmap(file);
      const origWidth = bitmap.width;
      let { width, height } = bitmap;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();

      const webpBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
      if (webpBlob && (webpBlob.size < file.size || width !== origWidth)) {
        return { blob: webpBlob, ext: "webp" };
      }
    } catch {
      // Fallback to original file if canvas/createImageBitmap fails (e.g. SVG or unsupported format)
    }
    const fallbackExt = (file.type && file.type.split("/")[1]?.split("+")[0]) || "png";
    return { blob: file, ext: fallbackExt.replace(/[^a-z0-9]/gi, "") || "png" };
  }

  async function saveMediaToIdb(mediaId, blob) {
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_MEDIA_STORE, "readwrite");
      tx.objectStore(IDB_MEDIA_STORE).put(blob, mediaId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadMediaFromIdb(mediaId) {
    try {
      const db = await openHandleDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_MEDIA_STORE, "readonly");
        const req = tx.objectStore(IDB_MEDIA_STORE).get(mediaId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function writeMediaToAssetsDir(dirHandle, mediaId, blob) {
    if (!dirHandle) return;
    try {
      const assetsDir = await dirHandle.getDirectoryHandle(MEDIA_ASSETS_DIR, { create: true });
      const fileHandle = await assetsDir.getFileHandle(mediaId, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      console.warn(`Folder sync write failed for ${MEDIA_ASSETS_DIR}/${mediaId}:`, err);
    }
  }

  async function readMediaFromAssetsDir(dirHandle, mediaId) {
    if (!dirHandle) return null;
    try {
      const assetsDir = await dirHandle.getDirectoryHandle(MEDIA_ASSETS_DIR, { create: false });
      const fileHandle = await assetsDir.getFileHandle(mediaId, { create: false });
      return await fileHandle.getFile();
    } catch {
      return null;
    }
  }

  async function getMediaObjectUrl(mediaId) {
    if (!mediaId) return null;
    if (mediaUrlCache.has(mediaId)) {
      return mediaUrlCache.get(mediaId);
    }
    let blob = await loadMediaFromIdb(mediaId);
    if (!blob && ui.dirHandle) {
      blob = await readMediaFromAssetsDir(ui.dirHandle, mediaId);
      if (blob) {
        try {
          await saveMediaToIdb(mediaId, blob);
        } catch {
          // Non-fatal if IDB cache write fails
        }
      }
    }
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    mediaUrlCache.set(mediaId, url);
    return url;
  }

  async function saveAndSyncMedia(file) {
    const { blob, ext } = await compressImageBlob(file);
    const mediaId = generateMediaId(ext);
    await saveMediaToIdb(mediaId, blob);
    const objectUrl = URL.createObjectURL(blob);
    mediaUrlCache.set(mediaId, objectUrl);
    if (ui.dirHandle) {
      writeMediaToAssetsDir(ui.dirHandle, mediaId, blob);
    }
    return { mediaId, objectUrl };
  }

  function hydrateEditorMedia(container) {
    if (!container) return;
    const imgs = container.querySelectorAll("img[data-media-id]");
    imgs.forEach(async (img) => {
      const mediaId = img.getAttribute("data-media-id");
      if (!mediaId) return;
      const savedWidth = parseInt(img.getAttribute("data-width") || "", 10);
      if (Number.isFinite(savedWidth) && savedWidth >= 60 && savedWidth <= 2000) {
        img.style.width = `${savedWidth}px`;
      }
      const url = await getMediaObjectUrl(mediaId);
      if (url && img.isConnected) {
        img.src = url;
      } else if (!url && img.isConnected) {
        img.alt = img.alt || `Missing image (${mediaId})`;
      }
    });
  }

  function attachNoteImageResizeOverlay(editor, onChange) {
    const overlay = document.getElementById("note-img-overlay");
    const handle = document.getElementById("note-img-resize-handle");
    if (!overlay || !handle || !editor) return;

    let activeImg = null;
    let hideTimer = null;
    let isDragging = false;

    function syncOverlayPosition() {
      if (!activeImg || !activeImg.isConnected || overlay.classList.contains("hidden")) return;
      const rect = activeImg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        hideOverlay();
        return;
      }
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;

      const currentW = activeImg.getAttribute("data-width") || "";
      overlay.querySelectorAll("[data-img-width]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-img-width") === currentW);
      });
    }

    function showOverlay(img) {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      activeImg = img;
      overlay.classList.remove("hidden");
      syncOverlayPosition();
    }

    function hideOverlay() {
      if (isDragging) return;
      activeImg = null;
      overlay.classList.add("hidden");
    }

    function scheduleHide() {
      if (isDragging) return;
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(hideOverlay, 140);
    }

    editor.addEventListener("mouseover", (e) => {
      const img = e.target.closest("img[data-media-id]");
      if (img && editor.contains(img)) {
        showOverlay(img);
      }
    });

    editor.addEventListener("mouseout", (e) => {
      const img = e.target.closest("img[data-media-id]");
      if (img) scheduleHide();
    });

    overlay.addEventListener("mouseenter", () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });

    overlay.addEventListener("mouseleave", scheduleHide);
    editor.addEventListener("scroll", () => {
      if (activeImg) syncOverlayPosition();
    });
    window.addEventListener("resize", () => {
      if (activeImg) syncOverlayPosition();
    });

    overlay.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn || !activeImg) return;
      e.preventDefault();
      e.stopPropagation();

      if (btn.getAttribute("data-img-action") === "zoom") {
        if (activeImg.src) openMediaLightbox(activeImg.src, activeImg.alt);
        return;
      }

      const widthVal = btn.getAttribute("data-img-width");
      if (widthVal) {
        activeImg.setAttribute("data-width", widthVal);
        activeImg.style.width = `${widthVal}px`;
      } else {
        activeImg.removeAttribute("data-width");
        activeImg.style.width = "";
      }
      syncOverlayPosition();
      onChange();
    });

    handle.addEventListener("pointerdown", (e) => {
      if (!activeImg) return;
      e.preventDefault();
      e.stopPropagation();
      isDragging = true;
      handle.setPointerCapture(e.pointerId);

      const startX = e.clientX;
      const startWidth = activeImg.getBoundingClientRect().width;
      const maxEditorWidth = Math.max(200, editor.clientWidth - 16);

      function onMove(moveEvent) {
        if (!isDragging || !activeImg) return;
        const deltaX = moveEvent.clientX - startX;
        const nextWidth = Math.round(Math.min(maxEditorWidth, Math.max(80, startWidth + deltaX)));
        activeImg.setAttribute("data-width", String(nextWidth));
        activeImg.style.width = `${nextWidth}px`;
        syncOverlayPosition();
      }

      function onUp(upEvent) {
        if (!isDragging) return;
        isDragging = false;
        try {
          handle.releasePointerCapture(upEvent.pointerId);
        } catch {
          // Ignore if already released
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        onChange();
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }

  async function reconcileNotesMediaWithFolder(dirHandle) {
    if (!dirHandle || !Array.isArray(notesState?.notes)) return;
    const mediaIds = new Set();
    const tmp = document.createElement("div");
    for (const note of notesState.notes) {
      if (!note?.html || !note.html.includes("data-media-id")) continue;
      tmp.innerHTML = note.html;
      tmp.querySelectorAll("img[data-media-id]").forEach((img) => {
        const id = img.getAttribute("data-media-id");
        if (id && /^[a-zA-Z0-9._-]+$/.test(id)) mediaIds.add(id);
      });
    }
    if (mediaIds.size === 0) return;

    let assetsDir = null;
    try {
      assetsDir = await dirHandle.getDirectoryHandle(MEDIA_ASSETS_DIR, { create: true });
    } catch {
      return;
    }

    for (const mediaId of mediaIds) {
      try {
        await assetsDir.getFileHandle(mediaId, { create: false });
        // Already exists in assets/
      } catch {
        // Missing in assets/ — push from IndexedDB if we have it
        const blob = await loadMediaFromIdb(mediaId);
        if (blob) {
          await writeMediaToAssetsDir(dirHandle, mediaId, blob);
        }
      }
    }
  }

  async function tryAutoReconnectFolder() {
    if (!window.showDirectoryPicker) return;
    const saved = await loadSavedFolderHandle();
    if (!saved || typeof saved.queryPermission !== "function") return;
    try {
      const perm = await saved.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        await applyFolderHandle(saved);
      }
    } catch {
      // Handle became invalid; user can reconnect manually
    }
  }

  async function reconnectOrPickFolder() {
    const saved = await loadSavedFolderHandle();
    if (saved && typeof saved.requestPermission === "function") {
      try {
        const perm = await saved.requestPermission({ mode: "readwrite" });
        if (perm !== "granted") return;
        await applyFolderHandle(saved);
        return;
      } catch {
        // Saved handle is stale (e.g. folder moved/deleted) — fall back to picker
        await clearSavedFolderHandle();
      }
    }
    await connectLocalFolder();
  }

  async function applyFolderHandle(handle) {
    ui.dirHandle = handle;
    ui.folderBannerDismissed = false;
    localStorage.setItem(FOLDER_EXPECTED_KEY, handle.name);
    const btn = document.getElementById("btn-connect-folder");
    const statusText = document.getElementById("sidebar-folder-status");
    if (btn) btn.classList.add("connected");
    if (statusText) statusText.textContent = `Synced: ${handle.name}`;
    updateFolderBanner();
    renderSettings();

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

    try {
      const noteHandle = await handle.getFileHandle("notes.json");
      const noteFile = await noteHandle.getFile();
      const noteText = await noteFile.text();
      if (noteText.trim()) {
        const parsed = JSON.parse(noteText);
        if (parsed && Array.isArray(parsed.notes)) {
          notesState = { notes: parsed.notes };
          localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notesState, null, 2));
          render();
        }
      }
    } catch {
      await persistNotes();
    }

    await reconcileNotesMediaWithFolder(handle);
    if (ui.activeView === "notes" && els.noteRichEditor) {
      hydrateEditorMedia(els.noteRichEditor);
    }

    try {
      const jiraHandle = await handle.getFileHandle("jira.json");
      const jiraFile = await jiraHandle.getFile();
      const jiraText = await jiraFile.text();
      if (jiraText.trim()) {
        jiraState.issues = normalizeJiraPayload(JSON.parse(jiraText));
        jiraState.lastSyncedAt = new Date().toISOString();
        jiraState.syncSource = "jira.json (Folder)";
        persistJira();
        renderJira();
      }
    } catch {
      // jira.json is optional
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
      await saveFolderHandle(handle);
      await applyFolderHandle(handle);
    } catch (err) {
      if (err.name !== "AbortError") {
        alert("Folder sync error: " + err.message);
      }
    }
  }

  // Command Palette
  const COMMANDS = [
    { label: "Go to Intent", shortcut: "View", action: () => switchView("intent") },
    { label: "Go to Roadmap", shortcut: "View", action: () => switchView("roadmap") },
    { label: "Go to To-Dos", shortcut: "View", action: () => switchView("todos") },
    { label: "Go to Notes", shortcut: "View", action: () => switchView("notes") },
    { label: "Go to Jira", shortcut: "View", action: () => switchView("jira") },
    { label: "Go to Settings", shortcut: "View", action: () => switchView("settings") },
    {
      label: "Sync Jira",
      shortcut: "Jira",
      action: () => {
        if (ui.activeView !== "jira") switchView("jira");
        syncJiraNow();
      },
    },
    {
      label: "Update Epic Status",
      shortcut: "Jira",
      action: () => {
        if (ui.activeView !== "jira") switchView("jira");
        openJiraStatusModal("Epic");
      },
    },
    {
      label: "Update Story Status",
      shortcut: "Jira",
      action: () => {
        if (ui.activeView !== "jira") switchView("jira");
        openJiraStatusModal("Story");
      },
    },
    {
      label: "New Intent",
      shortcut: "Create",
      action: () => {
        if (ui.activeView !== "intent") switchView("intent");
        startNewIntent();
      },
    },
    {
      label: "New To-Do",
      shortcut: "Create",
      action: () => {
        if (ui.activeView !== "todos") switchView("todos");
        addTodo();
      },
    },
    {
      label: "New Meeting",
      shortcut: "Create",
      action: () => {
        if (ui.activeView !== "notes") switchView("notes");
        addMeetingNote();
      },
    },
    {
      label: "Import Meetings (7am)",
      shortcut: "Notes",
      action: () => {
        if (ui.activeView !== "notes") switchView("notes");
        els.importMeetingsModal?.classList.remove("hidden");
        els.notesImportInput?.focus();
      },
    },
    ...getRollingQuarters().map((q) => ({
      label: `Filter: Q${q}`,
      shortcut: "Intent",
      action: () => clickHorizon(`q${q}`),
    })),
    { label: "Filter: All Horizons", shortcut: "Intent", action: () => clickHorizon("all") },
    { label: "Export intent.json", shortcut: "JSON", action: () => exportJsonFile() },
    { label: "Export todos.json", shortcut: "JSON", action: () => downloadJson("todos.json", todosState) },
    { label: "Export notes.json", shortcut: "JSON", action: () => downloadJson("notes.json", notesState) },
    { label: "View / Edit Raw intent.json", shortcut: "JSON", action: () => openRawJsonModal() },
    { label: "Toggle Dark / Light Theme", shortcut: "UI", action: () => toggleTheme() },
  ];

  function clickHorizon(h) {
    if (ui.activeView !== "intent") switchView("intent");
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
    renderSettings();
  }

  function renderSettings() {
    const currentTheme = document.documentElement.getAttribute("data-theme") || "dark";
    document.querySelectorAll(".settings-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchSettingsTab(btn.dataset.settingsTab));
    });
    document.querySelectorAll("#settings-theme-group .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeChoice === currentTheme);
    });
    document.querySelectorAll("[data-pref-key]").forEach((btn) => {
      const key = btn.dataset.prefKey;
      const val = btn.dataset.prefVal === "true";
      btn.classList.toggle("active", Boolean(ui[key]) === val);
    });
    const folderStatus = document.getElementById("settings-folder-status");
    const expectedFolder = localStorage.getItem(FOLDER_EXPECTED_KEY);
    if (folderStatus) {
      if (ui.dirHandle) {
        folderStatus.textContent = `Connected: ${ui.dirHandle.name}`;
      } else if (expectedFolder) {
        folderStatus.textContent = `Disconnected (last: ${expectedFolder})`;
      } else {
        folderStatus.textContent = "Not connected (using browser localStorage)";
      }
    }
    const forgetBtn = document.getElementById("btn-settings-forget-folder");
    if (forgetBtn) {
      forgetBtn.classList.toggle("hidden", !expectedFolder);
    }
    const cfg = jiraState.config || {};
    if (els.jiraBaseUrl) els.jiraBaseUrl.value = cfg.baseUrl || "";
    if (els.jiraApiVersion) els.jiraApiVersion.value = cfg.apiMode || "v2-token";
    if (els.jiraDefaultProject) els.jiraDefaultProject.value = cfg.defaultProject || "";
    if (els.jiraJql) els.jiraJql.value = cfg.jql || "assignee = currentUser() ORDER BY updated DESC";
    if (els.jiraEmail) els.jiraEmail.value = cfg.email || "";
    if (els.jiraToken) els.jiraToken.value = cfg.token || "";
    const aboutTeamInput = document.getElementById("settings-about-team");
    if (aboutTeamInput && document.activeElement !== aboutTeamInput) {
      aboutTeamInput.value = profileState.team || "";
    }
  }

  // =========================================================================
  // ROADMAP VIEW
  // =========================================================================
  function getRoadmapMonthOptions() {
    const now = new Date();
    const opts = [];
    for (let offset = -6; offset <= 24; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const val = `${y}-${String(m + 1).padStart(2, "0")}`;
      opts.push({
        value: val,
        label: d.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
        year: y,
        month: m,
      });
    }
    return opts;
  }

  function getCustomSelectConfig(mode = ui.roadmapCustomMode) {
    if (mode === "pi") {
      const groups = getRoadmapPiGroups();
      const curSprint = getCurrentSprint();
      const curIdx = curSprint ? Math.max(0, groups.findIndex((g) => g.pi === curSprint.pi)) : 0;
      return {
        options: groups.map((g) => ({ value: g.pi, label: `PI ${g.pi}`, group: g })),
        startKey: "roadmapCustomPiStart",
        endKey: "roadmapCustomPiEnd",
        defaultStartIdx: curIdx,
        defaultSpan: 3,
      };
    }
    if (mode === "sprint") {
      const curSprint = getCurrentSprint();
      const curIdx = curSprint
        ? Math.max(0, piCalendar.findIndex((s) => s.pi === curSprint.pi && s.sprint === curSprint.sprint))
        : 0;
      return {
        options: piCalendar.map((s) => ({
          value: `${s.pi}|${s.sprint}`,
          label: `PI ${s.pi} · S${s.sprint}`,
          sprint: s,
        })),
        startKey: "roadmapCustomSprintStart",
        endKey: "roadmapCustomSprintEnd",
        defaultStartIdx: curIdx,
        defaultSpan: 5,
      };
    }
    if (mode === "month") {
      const opts = getRoadmapMonthOptions();
      const now = new Date();
      const curVal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const curIdx = Math.max(0, opts.findIndex((o) => o.value === curVal));
      return {
        options: opts,
        startKey: "roadmapCustomMonthStart",
        endKey: "roadmapCustomMonthEnd",
        defaultStartIdx: curIdx,
        defaultSpan: 5,
      };
    }
    return null;
  }

  function ensureCustomRangeDefaults() {
    ["pi", "sprint", "month"].forEach((mode) => {
      const cfg = getCustomSelectConfig(mode);
      if (!cfg || !cfg.options.length) return;
      const { options, startKey, endKey, defaultStartIdx, defaultSpan } = cfg;
      if (!ui[startKey] || !options.some((o) => o.value === ui[startKey])) {
        const sIdx = Math.min(options.length - 1, Math.max(0, defaultStartIdx));
        ui[startKey] = options[sIdx].value;
        if (!ui[endKey] || !options.some((o) => o.value === ui[endKey])) {
          ui[endKey] = options[Math.min(options.length - 1, sIdx + defaultSpan)].value;
        }
      } else if (!ui[endKey] || !options.some((o) => o.value === ui[endKey])) {
        ui[endKey] = ui[startKey];
      }
    });
  }

  function updateCustomSelectRange(which, value) {
    const cfg = getCustomSelectConfig();
    if (!cfg || !cfg.options.length) return;
    const { options, startKey, endKey } = cfg;
    if (which === "start") {
      ui[startKey] = value;
      const sIdx = options.findIndex((o) => o.value === ui[startKey]);
      const eIdx = options.findIndex((o) => o.value === ui[endKey]);
      if (sIdx !== -1 && eIdx !== -1 && sIdx > eIdx) {
        ui[endKey] = ui[startKey];
      }
    } else {
      ui[endKey] = value;
      const sIdx = options.findIndex((o) => o.value === ui[startKey]);
      const eIdx = options.findIndex((o) => o.value === ui[endKey]);
      if (sIdx !== -1 && eIdx !== -1 && eIdx < sIdx) {
        ui[startKey] = ui[endKey];
      }
    }
  }

  function populateCustomSelects() {
    const cfg = getCustomSelectConfig();
    const startSel = document.getElementById("rm-custom-sel-start");
    const endSel = document.getElementById("rm-custom-sel-end");
    if (!cfg || !startSel || !endSel) return;
    const optionsHtml = cfg.options
      .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
      .join("");
    startSel.innerHTML = optionsHtml;
    endSel.innerHTML = optionsHtml;
    if (ui[cfg.startKey]) startSel.value = ui[cfg.startKey];
    if (ui[cfg.endKey]) endSel.value = ui[cfg.endKey];
  }

  function addDaysToIso(iso, days) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d + days);
    const pad = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }

  function shiftCustomRoadmap(delta) {
    const cfg = getCustomSelectConfig();
    if (cfg && cfg.options.length) {
      const { options, startKey, endKey } = cfg;
      const sIdx = options.findIndex((o) => o.value === ui[startKey]);
      const eIdx = options.findIndex((o) => o.value === ui[endKey]);
      if (sIdx === -1 || eIdx === -1) return;
      const span = Math.max(0, eIdx - sIdx);
      const nextStart = Math.min(Math.max(0, options.length - 1 - span), Math.max(0, sIdx + delta));
      ui[startKey] = options[nextStart].value;
      ui[endKey] = options[Math.min(options.length - 1, nextStart + span)].value;
    } else if (ui.roadmapCustomMode === "date") {
      const sMs = new Date(ui.roadmapCustomDateStart + "T00:00:00").getTime();
      const eMs = new Date(ui.roadmapCustomDateEnd + "T00:00:00").getTime();
      const spanDays = Math.max(1, Math.round((eMs - sMs) / 86400000) + 1);
      ui.roadmapCustomDateStart = addDaysToIso(ui.roadmapCustomDateStart, delta * spanDays);
      ui.roadmapCustomDateEnd = addDaysToIso(ui.roadmapCustomDateEnd, delta * spanDays);
    }
    syncRoadmapControls();
  }

  function resetCustomRoadmapToToday() {
    const cfg = getCustomSelectConfig();
    if (cfg && cfg.options.length) {
      const { options, startKey, endKey, defaultStartIdx, defaultSpan } = cfg;
      const sIdx = options.findIndex((o) => o.value === ui[startKey]);
      const eIdx = options.findIndex((o) => o.value === ui[endKey]);
      const span = sIdx !== -1 && eIdx !== -1 ? Math.max(0, eIdx - sIdx) : defaultSpan;
      const startIdx = Math.min(Math.max(0, options.length - 1 - span), Math.max(0, defaultStartIdx));
      ui[startKey] = options[startIdx].value;
      ui[endKey] = options[Math.min(options.length - 1, startIdx + span)].value;
    } else if (ui.roadmapCustomMode === "date") {
      const sMs = new Date(ui.roadmapCustomDateStart + "T00:00:00").getTime();
      const eMs = new Date(ui.roadmapCustomDateEnd + "T00:00:00").getTime();
      const spanDays = Math.max(1, Math.round((eMs - sMs) / 86400000));
      const todayIso = getLocalDateStr(0);
      ui.roadmapCustomDateStart = todayIso;
      ui.roadmapCustomDateEnd = addDaysToIso(todayIso, spanDays);
    }
    syncRoadmapControls();
  }

  function syncRoadmapControls() {
    ensureCustomRangeDefaults();
    document.querySelectorAll("#roadmap-tl-spans .seg-btn[data-span]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.span === ui.roadmapSpan);
    });
    const customBar = document.getElementById("roadmap-custom-bar");
    if (customBar) {
      customBar.classList.toggle("hidden", !(ui.roadmapSpan === "custom" && ui.roadmapCustomOpen));
    }
    const addPopover = document.getElementById("roadmap-add-popover");
    if (addPopover) {
      addPopover.classList.toggle("hidden", !ui.roadmapAddOpen);
    }
    document.querySelectorAll("#roadmap-custom-mode .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === ui.roadmapCustomMode);
    });
    const isDateMode = ui.roadmapCustomMode === "date";
    const selectInputs = document.getElementById("rm-custom-select-inputs");
    const dateInputs = document.getElementById("rm-custom-date-inputs");
    if (selectInputs) selectInputs.classList.toggle("hidden", isDateMode);
    if (dateInputs) dateInputs.classList.toggle("hidden", !isDateMode);

    if (!isDateMode) {
      populateCustomSelects();
    }

    const dateStartEl = document.getElementById("rm-custom-date-start");
    const dateEndEl = document.getElementById("rm-custom-date-end");
    if (dateStartEl) dateStartEl.value = ui.roadmapCustomDateStart;
    if (dateEndEl) dateEndEl.value = ui.roadmapCustomDateEnd;

    const compBtn = document.getElementById("btn-rm-tl-compressed");
    if (compBtn) {
      compBtn.classList.toggle("active", ui.roadmapCompressed);
      compBtn.setAttribute("aria-pressed", ui.roadmapCompressed ? "true" : "false");
    }
    const epicsBtn = document.getElementById("btn-rm-tl-epics");
    if (epicsBtn) {
      epicsBtn.classList.toggle("active", ui.roadmapShowAllEpics);
      epicsBtn.setAttribute("aria-pressed", ui.roadmapShowAllEpics ? "true" : "false");
    }
    const rmProductBtn = document.getElementById("btn-rm-tl-group-product");
    if (rmProductBtn) {
      rmProductBtn.classList.toggle("active", ui.roadmapGroupByProduct);
      rmProductBtn.setAttribute("aria-pressed", ui.roadmapGroupByProduct ? "true" : "false");
    }
    const doneBtn = document.getElementById("btn-rm-tl-done");
    if (doneBtn) {
      doneBtn.classList.toggle("active", ui.roadmapShowDone);
      doneBtn.setAttribute("aria-pressed", ui.roadmapShowDone ? "true" : "false");
    }
  }

  function getRoadmapIntents() {
    const q = ui.activeView === "roadmap" ? ui.searchQuery : "";
    return state.intents
      .filter((item) => {
        if (!ui.roadmapShowDone && item.status === "done") return false;
        if (q) {
          const hay = [item.title, item.team, item.engLead, item.why, item.waitingOn, item.start, item.end]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => compareSpanValues(a.start, b.start) || compareSpanValues(a.end, b.end));
  }

  function getRoadmapPiGroups() {
    const groups = [];
    const byPi = new Map();
    piCalendar.forEach((s) => {
      if (!byPi.has(s.pi)) {
        const g = { pi: s.pi, sprints: [] };
        byPi.set(s.pi, g);
        groups.push(g);
      }
      byPi.get(s.pi).sprints.push(s);
    });
    return groups;
  }

  function buildDateRangeColumns(startIso, endIso) {
    let sIso = startIso || getLocalDateStr(0);
    let eIso = endIso || sIso;
    if (eIso < sIso) [sIso, eIso] = [eIso, sIso];

    const [sy, sm, sd] = sIso.split("-").map(Number);
    const [ey, em, ed] = eIso.split("-").map(Number);
    const winStart = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
    const winEnd = new Date(ey, em - 1, ed, 23, 59, 59, 999);
    const startMs = winStart.getTime();
    const endMs = winEnd.getTime();
    const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000));
    const columns = [];

    if (totalDays <= 21) {
      for (let d = 0; d < totalDays; d++) {
        const cStart = new Date(sy, sm - 1, sd + d, 0, 0, 0, 0);
        const cEnd = new Date(sy, sm - 1, sd + d, 23, 59, 59, 999);
        columns.push({
          label: cStart.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          startMs: cStart.getTime(),
          endMs: Math.min(endMs, cEnd.getTime()),
        });
      }
    } else if (totalDays <= 90) {
      let cur = new Date(winStart);
      while (cur.getTime() <= endMs) {
        const nextEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 6, 23, 59, 59, 999);
        const clampedEnd = Math.min(endMs, nextEnd.getTime());
        columns.push({
          label: cur.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          startMs: cur.getTime(),
          endMs: clampedEnd,
        });
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7, 0, 0, 0, 0);
      }
    } else if (totalDays <= 400) {
      let cur = new Date(sy, sm - 1, 1, 0, 0, 0, 0);
      while (cur.getTime() <= endMs) {
        const mEnd = new Date(cur.getFullYear(), cur.getMonth() + 1, 0, 23, 59, 59, 999);
        columns.push({
          label: cur.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
          startMs: Math.max(startMs, cur.getTime()),
          endMs: Math.min(endMs, mEnd.getTime()),
        });
        cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1, 0, 0, 0, 0);
      }
    } else {
      const startQMonth = Math.floor((sm - 1) / 3) * 3;
      let cur = new Date(sy, startQMonth, 1, 0, 0, 0, 0);
      while (cur.getTime() <= endMs) {
        const qEnd = new Date(cur.getFullYear(), cur.getMonth() + 3, 0, 23, 59, 59, 999);
        const qNum = Math.floor(cur.getMonth() / 3) + 1;
        columns.push({
          label: `Q${qNum} ${cur.getFullYear()}`,
          startMs: Math.max(startMs, cur.getTime()),
          endMs: Math.min(endMs, qEnd.getTime()),
        });
        cur = new Date(cur.getFullYear(), cur.getMonth() + 3, 1, 0, 0, 0, 0);
      }
    }

    const fmtFull = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    return {
      startMs,
      endMs,
      rangeLabel: `${fmtFull(winStart)} – ${fmtFull(winEnd)}`,
      columns,
    };
  }

  function getRoadmapWindow() {
    const now = new Date();
    const fmtRange = (d) => d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    const toStartMs = (iso) => new Date(iso + "T00:00:00").getTime();
    const toEndMs = (iso) => new Date(iso + "T23:59:59").getTime();

    if (ui.roadmapSpan === "custom") {
      ensureCustomRangeDefaults();
      if (ui.roadmapCustomMode === "pi" && piCalendar.length) {
        const piGroups = getRoadmapPiGroups();
        let sIdx = piGroups.findIndex((g) => g.pi === ui.roadmapCustomPiStart);
        let eIdx = piGroups.findIndex((g) => g.pi === ui.roadmapCustomPiEnd);
        if (sIdx === -1) sIdx = 0;
        if (eIdx === -1) eIdx = sIdx;
        if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
        const slice = piGroups.slice(sIdx, eIdx + 1);
        if (slice.length === 1) {
          const g = slice[0];
          const columns = g.sprints.map((s) => ({
            label: `${s.pi} · S${s.sprint}`,
            startMs: toStartMs(s.startDate),
            endMs: toEndMs(s.endDate),
          }));
          const firstStart = g.sprints[0].startDate;
          const lastEnd = g.sprints[g.sprints.length - 1].endDate;
          return {
            startMs: toStartMs(firstStart),
            endMs: toEndMs(lastEnd),
            rangeLabel: `PI ${g.pi} (${fmtRange(new Date(firstStart + "T00:00:00"))} – ${fmtRange(new Date(lastEnd + "T00:00:00"))})`,
            columns,
          };
        }
        if (slice.length > 1) {
          const columns = slice.map((g) => ({
            label: `PI ${g.pi}`,
            startMs: toStartMs(g.sprints[0].startDate),
            endMs: toEndMs(g.sprints[g.sprints.length - 1].endDate),
          }));
          const firstStart = slice[0].sprints[0].startDate;
          const lastGroup = slice[slice.length - 1];
          const lastEnd = lastGroup.sprints[lastGroup.sprints.length - 1].endDate;
          return {
            startMs: toStartMs(firstStart),
            endMs: toEndMs(lastEnd),
            rangeLabel: `PI ${slice[0].pi} – PI ${lastGroup.pi} (${fmtRange(new Date(firstStart + "T00:00:00"))} – ${fmtRange(new Date(lastEnd + "T00:00:00"))})`,
            columns,
          };
        }
      }
      if (ui.roadmapCustomMode === "sprint" && piCalendar.length) {
        const cfg = getCustomSelectConfig("sprint");
        let sIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomSprintStart);
        let eIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomSprintEnd);
        if (sIdx === -1) sIdx = 0;
        if (eIdx === -1) eIdx = sIdx;
        if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
        const slice = cfg.options.slice(sIdx, eIdx + 1).map((o) => o.sprint);
        if (slice.length) {
          const columns = slice.map((s) => ({
            label: `${s.pi} · S${s.sprint}`,
            startMs: toStartMs(s.startDate),
            endMs: toEndMs(s.endDate),
          }));
          const first = slice[0];
          const last = slice[slice.length - 1];
          const spanLabel = slice.length === 1
            ? `PI ${first.pi} S${first.sprint}`
            : `PI ${first.pi} S${first.sprint} – PI ${last.pi} S${last.sprint}`;
          return {
            startMs: toStartMs(first.startDate),
            endMs: toEndMs(last.endDate),
            rangeLabel: `${spanLabel} (${fmtRange(new Date(first.startDate + "T00:00:00"))} – ${fmtRange(new Date(last.endDate + "T00:00:00"))})`,
            columns,
          };
        }
      }
      if (ui.roadmapCustomMode === "month") {
        const cfg = getCustomSelectConfig("month");
        let sIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomMonthStart);
        let eIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomMonthEnd);
        if (sIdx === -1) sIdx = 0;
        if (eIdx === -1) eIdx = sIdx;
        if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
        const slice = cfg.options.slice(sIdx, eIdx + 1);
        const columns = slice.map((m) => {
          const mStart = new Date(m.year, m.month, 1, 0, 0, 0, 0);
          const mEnd = new Date(m.year, m.month + 1, 0, 23, 59, 59, 999);
          return {
            label: mStart.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
            startMs: mStart.getTime(),
            endMs: mEnd.getTime(),
          };
        });
        const first = columns[0];
        const last = columns[columns.length - 1];
        return {
          startMs: first.startMs,
          endMs: last.endMs,
          rangeLabel: slice.length === 1
            ? slice[0].label
            : `${slice[0].label} – ${slice[slice.length - 1].label}`,
          columns,
        };
      }
      return buildDateRangeColumns(ui.roadmapCustomDateStart, ui.roadmapCustomDateEnd);
    }

    if (ui.roadmapSpan === "now-next" && piCalendar.length) {
      const piGroups = getRoadmapPiGroups();
      const curSprint = getCurrentSprint();
      const curPiIdx = curSprint ? piGroups.findIndex((g) => g.pi === curSprint.pi) : 0;
      const baseIdx = Math.max(0, curPiIdx);
      const piCount = 2;
      const maxStart = Math.max(0, piGroups.length - piCount);
      const startIdx = Math.min(maxStart, Math.max(0, baseIdx + ui.roadmapOffset));
      const slice = piGroups.slice(startIdx, startIdx + piCount);

      if (slice.length) {
        const sprints = slice.flatMap((g) => g.sprints);
        const columns = sprints.map((s) => ({
          label: `${s.pi} · S${s.sprint}`,
          startMs: toStartMs(s.startDate),
          endMs: toEndMs(s.endDate),
        }));
        const first = sprints[0];
        const last = sprints[sprints.length - 1];
        const firstGroup = slice[0];
        const lastGroup = slice[slice.length - 1];
        return {
          startMs: toStartMs(first.startDate),
          endMs: toEndMs(last.endDate),
          rangeLabel: `PI ${firstGroup.pi} – PI ${lastGroup.pi} (${fmtRange(new Date(first.startDate + "T00:00:00"))} – ${fmtRange(new Date(last.endDate + "T00:00:00"))})`,
          columns,
        };
      }
    }

    if (ui.roadmapSpan === "long-term") {
      const curQStartMonth = Math.floor(now.getMonth() / 3) * 3;
      const winStart = new Date(now.getFullYear(), curQStartMonth + ui.roadmapOffset * 3, 1);
      const winEnd = new Date(winStart.getFullYear(), winStart.getMonth() + 18, 0, 23, 59, 59);
      const columns = [];
      for (let i = 0; i < 6; i++) {
        const qStart = new Date(winStart.getFullYear(), winStart.getMonth() + i * 3, 1);
        const qEnd = new Date(qStart.getFullYear(), qStart.getMonth() + 3, 0, 23, 59, 59);
        const qNum = Math.floor(qStart.getMonth() / 3) + 1;
        columns.push({
          label: `Q${qNum} ${qStart.getFullYear()}`,
          startMs: qStart.getTime(),
          endMs: qEnd.getTime(),
        });
      }
      return {
        startMs: winStart.getTime(),
        endMs: winEnd.getTime(),
        rangeLabel: `${fmtRange(winStart)} – ${fmtRange(winEnd)}`,
        columns,
      };
    }

    // Default / short-term: Next 6 Months
    const winStart = new Date(now.getFullYear(), now.getMonth() + ui.roadmapOffset, 1);
    const winEnd = new Date(winStart.getFullYear(), winStart.getMonth() + 6, 0, 23, 59, 59);
    const columns = [];
    for (let i = 0; i < 6; i++) {
      const mStart = new Date(winStart.getFullYear(), winStart.getMonth() + i, 1);
      const mEnd = new Date(mStart.getFullYear(), mStart.getMonth() + 1, 0, 23, 59, 59);
      columns.push({
        label: mStart.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
        startMs: mStart.getTime(),
        endMs: mEnd.getTime(),
      });
    }
    return {
      startMs: winStart.getTime(),
      endMs: winEnd.getTime(),
      rangeLabel: `${fmtRange(winStart)} – ${fmtRange(winEnd)}`,
      columns,
    };
  }

  function buildRoadmapSlideHeader(rangeLabel) {
    return `
      <div class="roadmap-slide-header">
        <div class="roadmap-slide-eyebrow">PRODUCT ROADMAP · ${escapeHtml(rangeLabel)}</div>
        <div class="roadmap-legend">
          <span class="rm-legend-item"><span class="rm-dot status-not-started"></span>Not Started</span>
          <span class="rm-legend-item"><span class="rm-dot status-on-track"></span>On Track</span>
          <span class="rm-legend-item"><span class="rm-dot status-at-risk"></span>At Risk</span>
          <span class="rm-legend-item"><span class="rm-dot status-blocked"></span>Blocked</span>
          <span class="rm-legend-item"><span class="rm-dot status-paused"></span>Paused</span>
          ${ui.roadmapShowDone ? `<span class="rm-legend-item"><span class="rm-dot status-done"></span>Done</span>` : ""}
        </div>
      </div>
    `;
  }

  function openIntentFromRoadmap(intentId) {
    ui.selectedId = intentId;
    switchView("intent");
  }

  function mapTimeToGridPct(ts, columns) {
    const n = columns.length;
    if (!n) return 0;
    if (ts <= columns[0].startMs) return 0;
    if (ts >= columns[n - 1].endMs) return 100;
    for (let i = 0; i < n; i++) {
      const c = columns[i];
      if (ts <= c.endMs) {
        if (ts <= c.startMs) return (i / n) * 100;
        const frac = (ts - c.startMs) / Math.max(1, c.endMs - c.startMs);
        return ((i + frac) / n) * 100;
      }
    }
    return 100;
  }

  function renderRoadmap() {
    const canvas = document.getElementById("roadmap-timeline-canvas");
    if (!canvas) return;

    const win = getRoadmapWindow();
    const items = getRoadmapIntents();
    const todayMs = Date.now();
    const todayPct = todayMs >= win.startMs && todayMs <= win.endMs
      ? mapTimeToGridPct(todayMs, win.columns)
      : null;

    const scheduled = [];
    const unscheduled = [];
    items.forEach((item) => {
      const sMs = parseSpanTimestamp(item.start, false);
      const eMs = parseSpanTimestamp(item.end, true);
      let startMs = sMs ?? eMs;
      let endMs = eMs ?? (sMs !== null ? parseSpanTimestamp(item.start, true) : null);
      if (startMs === null || endMs === null) {
        unscheduled.push(item);
        return;
      }
      if (endMs < startMs) [startMs, endMs] = [endMs, startMs];
      if (endMs < win.startMs || startMs > win.endMs) return;
      const leftPct = mapTimeToGridPct(Math.max(startMs, win.startMs), win.columns);
      const rightPct = mapTimeToGridPct(Math.min(endMs, win.endMs), win.columns);
      const widthPct = Math.max(3, rightPct - leftPct);
      scheduled.push({ item, leftPct, widthPct });
    });

    const colHeadersHtml = win.columns
      .map((c) => `<div class="rm-gantt-col-hdr">${escapeHtml(c.label)}</div>`)
      .join("");
    const gridColsStyle = `grid-template-columns: repeat(${win.columns.length}, minmax(0, 1fr));`;

    let rowsHtml = "";
    if (!scheduled.length && !unscheduled.length) {
      rowsHtml = `<div class="roadmap-empty">No intents match the current filter.</div>`;
    } else if (ui.roadmapGroupByProduct) {
      const groups = groupItemsByProduct(scheduled, (entry) => entry.item.product);
      groups.forEach((group) => {
        rowsHtml += `
          <div class="rm-group-header">
            <span>${escapeHtml(group.label)}</span>
            <span class="rm-group-count">${group.items.length}</span>
          </div>
        `;
        group.items.forEach((entry) => {
          rowsHtml += buildTimelineRowHtml(entry, win, gridColsStyle, todayPct);
        });
      });
    } else {
      scheduled.forEach((entry) => {
        rowsHtml += buildTimelineRowHtml(entry, win, gridColsStyle, todayPct);
      });
    }

    let unscheduledHtml = "";
    if (unscheduled.length) {
      unscheduledHtml = `
        <div class="rm-unscheduled">
          <div class="rm-unscheduled-title">Not Slotted (${unscheduled.length})</div>
          <div class="rm-unscheduled-chips">
            ${unscheduled.map((it) => `
              <button type="button" class="rm-unscheduled-chip" data-intent-id="${escapeHtml(it.id)}">
                <span class="rm-dot status-${escapeHtml(it.status || "not-started")}"></span>
                <span>${escapeHtml(it.title || "Untitled Intent")}</span>
                ${it.team ? `<span class="muted">· ${escapeHtml(it.team)}</span>` : ""}
              </button>
            `).join("")}
          </div>
        </div>
      `;
    }

    const colTitle = ui.roadmapCompressed ? "Intent" : "Intent / Business Value";
    canvas.innerHTML = `
      ${buildRoadmapSlideHeader(win.rangeLabel)}
      <div class="rm-gantt-wrap${ui.roadmapCompressed ? " is-compressed" : ""}">
        <div class="rm-gantt-header">
          <div class="rm-gantt-label-hdr">${colTitle}</div>
          <div class="rm-gantt-cols" style="${gridColsStyle}">${colHeadersHtml}</div>
        </div>
        <div class="rm-gantt-body">
          ${rowsHtml}
        </div>
      </div>
      ${unscheduledHtml}
    `;

    canvas.querySelectorAll("[data-toggle-epics]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleEpics;
        if (!id) return;
        if (ui.roadmapExpandedIntents.has(id)) {
          ui.roadmapExpandedIntents.delete(id);
        } else {
          ui.roadmapExpandedIntents.add(id);
        }
        renderRoadmap();
      });
    });

    canvas.querySelectorAll("[data-intent-id]").forEach((el) => {
      el.addEventListener("click", () => openIntentFromRoadmap(el.dataset.intentId));
    });
  }

  function buildTimelineRowHtml(entry, win, gridColsStyle, todayPct) {
    const colCount = win.columns.length;
    const { item, leftPct, widthPct } = entry;
    const spanText = formatSpan(item) || "Scheduled";
    const bizValue = (item.why || "").trim();
    const gridCells = Array.from({ length: colCount }, () => `<div class="rm-gantt-cell"></div>`).join("");
    const todayLine = todayPct !== null ? `<div class="rm-today-line" style="left: ${todayPct.toFixed(2)}%"></div>` : "";
    const epics = normalizeEpicsList(item.epics);
    const isExpanded = epics.length > 0 && ui.roadmapExpandedIntents.has(item.id);
    const expandBtn = epics.length > 0
      ? `<button type="button" class="rm-expand-btn" data-toggle-epics="${escapeHtml(item.id)}" aria-expanded="${isExpanded ? "true" : "false"}" title="${isExpanded ? "Collapse" : "Expand"} ${epics.length} ${epics.length === 1 ? "epic" : "epics"}">${isExpanded ? "▾" : "▸"} ${epics.length}</button>`
      : "";

    let html = `
      <div class="rm-gantt-row">
        <div class="rm-gantt-label">
          <div class="rm-row-title-line">
            <div class="rm-row-title" data-intent-id="${escapeHtml(item.id)}" title="${escapeHtml(item.title || "Click to open in Intent view")}">${escapeHtml(item.title || "Untitled Intent")}</div>
            ${expandBtn}
          </div>
          ${!ui.roadmapCompressed && bizValue ? `<div class="rm-row-meta" data-intent-id="${escapeHtml(item.id)}" title="${escapeHtml(bizValue)}">${escapeHtml(bizValue)}</div>` : ""}
        </div>
        <div class="rm-gantt-track" style="${gridColsStyle}">
          ${gridCells}
          ${todayLine}
          <div class="rm-bar status-${escapeHtml(item.status || "not-started")}" style="left: ${leftPct.toFixed(2)}%; width: ${widthPct.toFixed(2)}%;">
            <span class="rm-bar-text">${escapeHtml(spanText)}</span>
          </div>
        </div>
      </div>
    `;

    if (isExpanded) {
      const jiraByKey = new Map((jiraState?.issues || []).map((iss) => [String(iss.key || "").toUpperCase(), iss]));
      const baseUrl = (jiraState.config?.baseUrl || "").replace(/\/+$/, "");
      epics.forEach((ep) => {
        const jiraIssue = jiraByKey.get(ep.key);
        const summary = ep.summary || jiraIssue?.summary || "";
        const statusLabel = jiraIssue?.status || "";
        const catClass = jiraIssue?.statusCategory ? `cat-${escapeHtml(jiraIssue.statusCategory)}` : "";
        const jiraUrl = jiraIssue?.url || (baseUrl ? `${baseUrl}/browse/${encodeURIComponent(ep.key)}` : "");
        const keyHtml = jiraUrl
          ? `<a class="rm-epic-key" href="${escapeHtml(jiraUrl)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(ep.key)} in Jira">${escapeHtml(ep.key)}</a>`
          : `<span class="rm-epic-key" title="Configure Jira Base URL in Settings to link">${escapeHtml(ep.key)}</span>`;

        // Determine epic timeline bar: use own start/end if present, else inherit parent intent span
        let barHtml = "";
        const hasOwnSpan = Boolean(ep.start || ep.end);
        if (hasOwnSpan) {
          const sMs = parseSpanTimestamp(ep.start, false);
          const eMs = parseSpanTimestamp(ep.end, true);
          let epStartMs = sMs ?? eMs;
          let epEndMs = eMs ?? (sMs !== null ? parseSpanTimestamp(ep.start, true) : null);
          if (epStartMs !== null && epEndMs !== null) {
            if (epEndMs < epStartMs) [epStartMs, epEndMs] = [epEndMs, epStartMs];
            if (epEndMs < win.startMs || epStartMs > win.endMs) {
              barHtml = `<span class="rm-epic-outside-note">Outside window (${escapeHtml(formatSpan(ep))})</span>`;
            } else {
              const epLeft = mapTimeToGridPct(Math.max(epStartMs, win.startMs), win.columns);
              const epRight = mapTimeToGridPct(Math.min(epEndMs, win.endMs), win.columns);
              const epWidth = Math.max(3, epRight - epLeft);
              barHtml = `
                <div class="rm-bar rm-epic-bar has-own-span ${catClass}" style="left: ${epLeft.toFixed(2)}%; width: ${epWidth.toFixed(2)}%;">
                  <span class="rm-bar-text">${escapeHtml(formatSpan(ep) || ep.key)}</span>
                </div>
              `;
            }
          }
        }
        if (!barHtml) {
          barHtml = `
            <div class="rm-bar rm-epic-bar ${catClass}" style="left: ${leftPct.toFixed(2)}%; width: ${widthPct.toFixed(2)}%;">
              <span class="rm-bar-text">${escapeHtml(ep.key)}</span>
            </div>
          `;
        }

        html += `
          <div class="rm-gantt-row rm-epic-row" title="${escapeHtml(summary ? `${ep.key}: ${summary}` : ep.key)}">
            <div class="rm-gantt-label rm-epic-label">
              <div class="rm-epic-title">
                <span class="rm-epic-arrow">↳</span>
                ${keyHtml}
                ${summary ? `<span class="rm-epic-summary">${escapeHtml(summary)}</span>` : ""}
              </div>
              ${statusLabel ? `<span class="rm-epic-status ${catClass}">${escapeHtml(statusLabel)}</span>` : ""}
            </div>
            <div class="rm-gantt-track" style="${gridColsStyle}">
              ${gridCells}
              ${todayLine}
              ${barHtml}
            </div>
          </div>
        `;
      });
    }

    return html;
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
      if (ui.todoStatusFilter !== "done" && t.status === "done" && !ui.showDoneTodos && !ui.pendingDoneIds.has(t.id)) {
        return false;
      }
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

        if (ui.pendingDoneTimers[todo.id]) {
          clearTimeout(ui.pendingDoneTimers[todo.id]);
          delete ui.pendingDoneTimers[todo.id];
        }

        if (next === "done" && !ui.showDoneTodos && ui.todoStatusFilter !== "done") {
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

      attachRichTextBehaviors(editor, () => {
        todo.html = sanitizeTodoHtml(editor.innerHTML);
        todo.updatedAt = new Date().toISOString();
        persistTodos();
      });

      wrap.appendChild(editor);
      if (todo.sourceNoteId) {
        const liveNote = notesState.notes.find((n) => n.id === todo.sourceNoteId);
        const noteTitle = liveNote ? liveNote.title : (todo.sourceNoteTitle || "Meeting");
        const noteDate = liveNote ? liveNote.date : (todo.sourceNoteDate || "");
        const srcBtn = document.createElement("button");
        srcBtn.type = "button";
        srcBtn.className = "todo-source-link";
        srcBtn.textContent = `↳ ${noteTitle}${noteDate ? ` (${noteDate})` : ""}`;
        srcBtn.title = "Jump to source meeting note";
        srcBtn.addEventListener("click", () => openNoteById(todo.sourceNoteId));
        wrap.appendChild(srcBtn);
      }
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
    const allowedTags = new Set(["B", "STRONG", "I", "EM", "A", "BR", "DIV", "P", "UL", "OL", "LI", "IMG"]);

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
        if (child.tagName === "IMG") {
          const mediaId = child.getAttribute("data-media-id") || "";
          if (!/^[a-zA-Z0-9._-]+$/.test(mediaId)) {
            child.remove();
            return;
          }
          const alt = child.getAttribute("alt") || "Pasted image";
          const rawWidth = parseInt(child.getAttribute("data-width") || "", 10);
          const hasValidWidth = Number.isFinite(rawWidth) && rawWidth >= 60 && rawWidth <= 2000;
          Array.from(child.attributes).forEach((attr) => child.removeAttribute(attr.name));
          child.setAttribute("data-media-id", mediaId);
          child.setAttribute("alt", alt);
          if (hasValidWidth) {
            child.setAttribute("data-width", String(rawWidth));
            child.style.width = `${rawWidth}px`;
          }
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

  async function insertImageFileIntoEditor(editor, file, onChange) {
    try {
      const { mediaId, objectUrl } = await saveAndSyncMedia(file);
      const img = document.createElement("img");
      img.setAttribute("data-media-id", mediaId);
      img.setAttribute("data-width", "220");
      img.style.width = "220px";
      img.setAttribute("alt", file.name || "Pasted image");
      img.src = objectUrl;

      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
        const range = selection.getRangeAt(0);
        range.deleteContents();
        range.insertNode(img);
        const after = document.createRange();
        after.setStartAfter(img);
        after.collapse(true);
        selection.removeAllRanges();
        selection.addRange(after);
      } else {
        editor.appendChild(img);
      }
      onChange();
    } catch (err) {
      console.warn("Failed to paste image into note:", err);
    }
  }

  function attachRichTextBehaviors(editor, onChange, options = {}) {
    const { allowImages = false } = options;
    editor.addEventListener("input", onChange);

    editor.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        document.execCommand("bold");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        document.execCommand("italic");
      } else if (e.key === "Tab") {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const li = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement)?.closest("li") : null;
        if (li && editor.contains(li)) {
          e.preventDefault();
          document.execCommand(e.shiftKey ? "outdent" : "indent");
          onChange();
        }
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
              const node = sel.anchorNode;
              const prefixStart = sel.anchorOffset - linePrefix.length;
              const delRange = document.createRange();
              delRange.setStart(node, prefixStart);
              delRange.setEnd(node, sel.anchorOffset);
              delRange.deleteContents();
              sel.removeAllRanges();
              sel.addRange(delRange);

              // Skip any empty text nodes when checking for a preceding <br>
              let prevSib = node.previousSibling;
              while (prevSib && prevSib.nodeType === Node.TEXT_NODE && prevSib.textContent === "") {
                const toRemove = prevSib;
                prevSib = prevSib.previousSibling;
                toRemove.remove();
              }

              const hasPrecedingBr = prefixStart === 0 && prevSib && prevSib.nodeName === "BR";
              if (lastNl >= 0 && node.textContent.charAt(lastNl) === "\n") {
                const nlRange = document.createRange();
                nlRange.setStart(node, lastNl);
                nlRange.setEnd(node, lastNl + 1);
                nlRange.deleteContents();
              } else if (hasPrecedingBr) {
                prevSib.remove();
              }

              const list = document.createElement(linePrefix === "1." ? "ol" : "ul");
              const li = document.createElement("li");
              li.appendChild(document.createElement("br"));
              list.appendChild(li);

              // If the caret is inside an otherwise-empty block child (e.g. <div>-<br></div>),
              // replace that block with the new list so execCommand can't merge preceding lines.
              const blockEl = parentEl !== editor ? parentEl.closest("div, p") : null;
              const blockIsEmptyLine =
                blockEl &&
                blockEl.parentElement === editor &&
                blockEl.textContent.trim() === "" &&
                !blockEl.querySelector("img, ul, ol");

              if (blockIsEmptyLine) {
                blockEl.replaceWith(list);
              } else {
                const insertRange = sel.getRangeAt(0);
                insertRange.insertNode(list);
                if (node.nodeType === Node.TEXT_NODE && node.textContent === "") {
                  node.remove();
                }
              }

              const caretRange = document.createRange();
              caretRange.setStart(li, 0);
              caretRange.collapse(true);
              sel.removeAllRanges();
              sel.addRange(caretRange);
              onChange();
            }
          }
        }
      }
    });

    editor.addEventListener("paste", (e) => {
      if (allowImages && e.clipboardData?.items) {
        const imageItems = Array.from(e.clipboardData.items).filter(
          (item) => item.kind === "file" && item.type.startsWith("image/")
        );
        if (imageItems.length > 0) {
          e.preventDefault();
          imageItems.forEach((item) => {
            const file = item.getAsFile();
            if (file) insertImageFileIntoEditor(editor, file, onChange);
          });
          return;
        }
      }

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
        onChange();
      }
    });

    if (allowImages) {
      editor.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
        }
      });

      editor.addEventListener("drop", (e) => {
        const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
        const imageFiles = files.filter((f) => f.type.startsWith("image/"));
        if (imageFiles.length > 0) {
          e.preventDefault();
          imageFiles.forEach((file) => insertImageFileIntoEditor(editor, file, onChange));
        }
      });
    }

    editor.addEventListener("click", (e) => {
      const img = e.target.closest("img[data-media-id]");
      if (img && img.src) {
        e.preventDefault();
        openMediaLightbox(img.src, img.alt);
        return;
      }
      const link = e.target.closest("a");
      if (link && (e.ctrlKey || e.metaKey) && isSafeUrl(link.href)) {
        e.preventDefault();
        window.open(link.href, "_blank", "noopener,noreferrer");
      }
    });
  }

  // =========================================================================
  // NOTES PLANE (notes.json)
  // =========================================================================

  function loadNotes() {
    try {
      const raw = localStorage.getItem(NOTES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.notes)) {
          return { notes: parsed.notes };
        }
      }
    } catch (err) {
      console.warn("Could not parse notes localStorage, using sample data.", err);
    }
    return structuredClone({ notes: SAMPLE_NOTES });
  }

  async function persistNotes() {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notesState, null, 2));
    if (ui.dirHandle) {
      try {
        const fileHandle = await ui.dirHandle.getFileHandle("notes.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(notesState, null, 2));
        await writable.close();
      } catch (err) {
        console.warn("Folder sync write failed for notes.json:", err);
      }
    }
  }

  function importSemicolonMeetings() {
    if (!els.notesImportInput) return;
    const raw = els.notesImportInput.value.trim();
    if (!raw) return;

    const targetDate = (els.notesImportDate && els.notesImportDate.value) || getLocalDateStr(0);
    const titles = raw
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    if (!titles.length) return;

    const createdIds = [];
    titles.forEach((title, idx) => {
      const id = "note-" + Date.now().toString(36) + "-" + idx + Math.random().toString(36).slice(2, 4);
      notesState.notes.push({
        id,
        date: targetDate,
        title,
        html: "",
        updatedAt: new Date().toISOString(),
      });
      createdIds.push(id);
    });

    els.notesImportInput.value = "";
    els.importMeetingsModal?.classList.add("hidden");
    ui.selectedNoteId = createdIds[0];
    ensureDateOffsetVisible(targetDate);
    persistNotes();
    renderNotesList();
    renderNoteEditor();
  }

  function reorderNoteBefore(sourceId, targetId) {
    const srcIdx = notesState.notes.findIndex((n) => n.id === sourceId);
    const tgtIdx = notesState.notes.findIndex((n) => n.id === targetId);
    if (srcIdx === -1 || tgtIdx === -1) return;

    const [moved] = notesState.notes.splice(srcIdx, 1);
    const newTgtIdx = notesState.notes.findIndex((n) => n.id === targetId);
    moved.date = notesState.notes[newTgtIdx].date;
    moved.updatedAt = new Date().toISOString();
    notesState.notes.splice(newTgtIdx, 0, moved);

    persistNotes();
    renderNotesList();
    if (ui.selectedNoteId === moved.id) {
      renderNoteEditor();
    }
  }

  function rescheduleSelectedNote(newDate) {
    const note = notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note || !newDate) return;
    flushPendingNoteSave();
    note.date = newDate;
    note.updatedAt = new Date().toISOString();
    ensureDateOffsetVisible(newDate);
    persistNotes();
    renderNotesList();
    renderNoteEditor();
  }

  function openNoteById(noteId) {
    const note = notesState.notes.find((n) => n.id === noteId);
    if (!note) return;
    ui.selectedNoteId = note.id;
    ensureDateOffsetVisible(note.date);
    switchView("notes");
  }

  function processNoteTodoTags() {
    if (!els.noteRichEditor || !ui.selectedNoteId) return;
    const sourceNote = notesState.notes.find((n) => n.id === ui.selectedNoteId);
    const editor = els.noteRichEditor;
    const tagRegex = /@todo\b[:\s-]*/i;
    let addedCount = 0;

    // Collect candidate blocks (list items, paragraphs, divs) or top-level text lines
    const candidates = Array.from(editor.querySelectorAll("li, p, div")).filter((el) => {
      // Only process leaf-ish blocks that don't contain child blocks with @todo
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
          todosState.todos.unshift({
            id: "todo-" + Date.now().toString(36) + "-" + addedCount + Math.random().toString(36).slice(2, 5),
            status: "todo",
            priority: "none",
            starred: false,
            html: cleanedHtml,
            targetDate: "",
            blocked: false,
            requestor: "",
            ...sourceMeta,
            updatedAt: new Date().toISOString(),
          });
          replaceTagWithCheck(el, /@todo\b/i);
          addedCount++;
        }
      });
    } else if (tagRegex.test(editor.textContent || "")) {
      // Fallback: plain text directly inside editor without block wrappers
      Array.from(editor.childNodes).forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && tagRegex.test(node.textContent || "")) {
          const text = node.textContent.replace(tagRegex, "").trim();
          if (text) {
            todosState.todos.unshift({
              id: "todo-" + Date.now().toString(36) + "-" + addedCount + Math.random().toString(36).slice(2, 5),
              status: "todo",
              priority: "none",
              starred: false,
              html: escapeHtml(text),
              targetDate: "",
              blocked: false,
              requestor: "",
              ...sourceMeta,
              updatedAt: new Date().toISOString(),
            });
            node.textContent = node.textContent.replace(/@todo\b/i, "☑");
            addedCount++;
          }
        }
      });
    }

    if (addedCount > 0) {
      persistTodos();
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

  function addMeetingNote() {
    flushPendingNoteSave();
    const targetDate = (els.notesImportDate && els.notesImportDate.value) || getLocalDateStr(0);
    const newNote = {
      id: "note-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      date: targetDate,
      title: "Untitled Meeting",
      html: "",
      updatedAt: new Date().toISOString(),
    };
    notesState.notes.push(newNote);
    ui.selectedNoteId = newNote.id;
    ensureDateOffsetVisible(targetDate);
    persistNotes();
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
    return notesState.notes.some((n) => n.date === dateStr);
  }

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

  function renderNotesList() {
    if (!els.notesDaysContainer) return;
    const q = ui.activeView === "notes" ? ui.searchQuery : "";
    const todayStr = getLocalDateStr(0);

    // If searching, show all matching notes grouped by date; otherwise show loaded day range
    let datesToRender = [];
    if (q) {
      const matchingDates = new Set(
        notesState.notes
          .filter((n) => {
            const hay = `${n.title} ${stripHtml(n.html || "")}`.toLowerCase();
            return hay.includes(q);
          })
          .map((n) => n.date)
      );
      datesToRender = Array.from(matchingDates).sort();
    } else {
      for (let offset = ui.notesStartOffset; offset <= ui.notesEndOffset; offset++) {
        const dStr = getLocalDateStr(offset);
        if (offset !== 0 && isWeekendDate(dStr) && !hasNotesOnDate(dStr)) continue;
        datesToRender.push(dStr);
      }
    }

    els.notesDaysContainer.innerHTML = "";
    if (!datesToRender.length) {
      els.notesDaysContainer.innerHTML = `<div class="notes-day-empty">No matching meetings.</div>`;
      return;
    }

    datesToRender.forEach((dateStr) => {
      const group = document.createElement("div");
      group.className = "notes-day-group";

      const dayNotes = notesState.notes.filter((n) => {
        if (n.date !== dateStr) return false;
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
            note.starred = !note.starred;
            starBtn.classList.toggle("is-starred", note.starred);
            starBtn.textContent = note.starred ? "★" : "☆";
            note.updatedAt = new Date().toISOString();
            persistNotes();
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
            els.notesDaysContainer.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
          });

          card.addEventListener("dragover", (e) => {
            if (!ui.dragNoteId || ui.dragNoteId === note.id) return;
            e.preventDefault();
            card.classList.add("drag-over");
          });

          card.addEventListener("dragleave", () => {
            card.classList.remove("drag-over");
          });

          card.addEventListener("drop", (e) => {
            e.preventDefault();
            card.classList.remove("drag-over");
            const sourceId = ui.dragNoteId;
            if (!sourceId || sourceId === note.id) return;
            reorderNoteBefore(sourceId, note.id);
          });

          group.appendChild(card);
        });
      }

      els.notesDaysContainer.appendChild(group);
    });
  }

  function renderNoteEditor() {
    if (!els.notesEditorEmpty || !els.notesEditorActive) return;
    const note = notesState.notes.find((n) => n.id === ui.selectedNoteId);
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

  function unwrapNoteSearchHighlights() {
    if (!els.noteRichEditor) return;
    const marks = els.noteRichEditor.querySelectorAll("mark.search-highlight");
    if (!marks.length) return;
    marks.forEach((mark) => {
      mark.replaceWith(document.createTextNode(mark.textContent || ""));
    });
    els.noteRichEditor.normalize();
  }

  function highlightNoteEditorMatches(scrollToFirst = false) {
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

  function flushPendingNoteSave() {
    if (ui.notesSaveTimer) {
      clearTimeout(ui.notesSaveTimer);
      ui.notesSaveTimer = null;
      commitNoteSave();
    }
  }

  function commitNoteSave() {
    const note = notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note) return;

    note.title = els.noteTitleInput.value.trim() || "Untitled Meeting";
    note.html = sanitizeTodoHtml(els.noteRichEditor.innerHTML);
    note.updatedAt = new Date().toISOString();
    persistNotes();
    renderNotesList();

    els.notesSaveFeedback.classList.remove("is-saving");
    els.notesSaveFeedback.textContent = "Saved ✓";
    if (ui.notesFeedbackTimer) clearTimeout(ui.notesFeedbackTimer);
    ui.notesFeedbackTimer = setTimeout(() => {
      els.notesSaveFeedback.textContent = "";
    }, 1500);
  }

  function deleteSelectedNote() {
    if (!ui.selectedNoteId) return;
    if (ui.notesSaveTimer) {
      clearTimeout(ui.notesSaveTimer);
      ui.notesSaveTimer = null;
    }
    notesState.notes = notesState.notes.filter((n) => n.id !== ui.selectedNoteId);
    ui.selectedNoteId = notesState.notes.find((n) => n.date === getLocalDateStr(0))?.id || notesState.notes[0]?.id || null;
    persistNotes();
    renderNotesList();
    renderNoteEditor();
  }

  function reorderNoteBefore(sourceId, targetId) {
    const srcIdx = notesState.notes.findIndex((n) => n.id === sourceId);
    const tgtIdx = notesState.notes.findIndex((n) => n.id === targetId);
    if (srcIdx === -1 || tgtIdx === -1) return;

    const [moved] = notesState.notes.splice(srcIdx, 1);
    const newTgtIdx = notesState.notes.findIndex((n) => n.id === targetId);
    moved.date = notesState.notes[newTgtIdx].date;
    moved.updatedAt = new Date().toISOString();
    notesState.notes.splice(newTgtIdx, 0, moved);

    persistNotes();
    renderNotesList();
    if (ui.selectedNoteId === moved.id) {
      renderNoteEditor();
    }
  }

  function rescheduleSelectedNote(newDate) {
    const note = notesState.notes.find((n) => n.id === ui.selectedNoteId);
    if (!note || !newDate) return;
    flushPendingNoteSave();
    note.date = newDate;
    note.updatedAt = new Date().toISOString();
    ensureDateOffsetVisible(newDate);
    persistNotes();
    renderNotesList();
    renderNoteEditor();
  }

  function openNoteById(noteId) {
    const note = notesState.notes.find((n) => n.id === noteId);
    if (!note) return;
    ui.selectedNoteId = note.id;
    ensureDateOffsetVisible(note.date);
    switchView("notes");
  }

  function processNoteTodoTags() {
    if (!els.noteRichEditor || !ui.selectedNoteId) return;
    const sourceNote = notesState.notes.find((n) => n.id === ui.selectedNoteId);
    const editor = els.noteRichEditor;
    const tagRegex = /@todo\b[:\s-]*/i;
    let addedCount = 0;

    // Collect candidate blocks (list items, paragraphs, divs) or top-level text lines
    const candidates = Array.from(editor.querySelectorAll("li, p, div")).filter((el) => {
      // Only process leaf-ish blocks that don't contain child blocks with @todo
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
          todosState.todos.unshift({
            id: "todo-" + Date.now().toString(36) + "-" + addedCount + Math.random().toString(36).slice(2, 5),
            status: "todo",
            priority: "none",
            starred: false,
            html: cleanedHtml,
            targetDate: "",
            blocked: false,
            requestor: "",
            ...sourceMeta,
            updatedAt: new Date().toISOString(),
          });
          replaceTagWithCheck(el, /@todo\b/i);
          addedCount++;
        }
      });
    } else if (tagRegex.test(editor.textContent || "")) {
      // Fallback: plain text directly inside editor without block wrappers
      Array.from(editor.childNodes).forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && tagRegex.test(node.textContent || "")) {
          const text = node.textContent.replace(tagRegex, "").trim();
          if (text) {
            todosState.todos.unshift({
              id: "todo-" + Date.now().toString(36) + "-" + addedCount + Math.random().toString(36).slice(2, 5),
              status: "todo",
              priority: "none",
              starred: false,
              html: escapeHtml(text),
              targetDate: "",
              blocked: false,
              requestor: "",
              ...sourceMeta,
              updatedAt: new Date().toISOString(),
            });
            node.textContent = node.textContent.replace(/@todo\b/i, "☑");
            addedCount++;
          }
        }
      });
    }

    if (addedCount > 0) {
      persistTodos();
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

  // =========================================================================
  // JIRA PLANE (Direct API or local jira.json)
  // =========================================================================

  function loadJira() {
    try {
      const raw = localStorage.getItem(JIRA_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.issues)) {
          return {
            config: parsed.config || {},
            sprintEndDate: parsed.sprintEndDate || "",
            lastSyncedAt: parsed.lastSyncedAt || "",
            syncSource: parsed.syncSource || "",
            issues: parsed.issues,
          };
        }
      }
    } catch (err) {
      console.warn("Could not parse jira localStorage.", err);
    }
    return {
      config: {
        baseUrl: "",
        apiMode: "v2-token",
        jql: "assignee = currentUser() ORDER BY updated DESC",
        email: "",
        token: "",
      },
      lastSyncedAt: "",
      syncSource: "",
      issues: [],
    };
  }

  function persistJira() {
    localStorage.setItem(JIRA_STORAGE_KEY, JSON.stringify(jiraState, null, 2));
  }

  function loadProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            team: typeof parsed.team === "string" ? parsed.team : "",
          };
        }
      }
    } catch (err) {
      console.warn("Could not parse profile settings:", err);
    }
    return { team: "" };
  }

  function saveProfile() {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profileState, null, 2));
  }

  function switchSettingsTab(tabName) {
    const target = tabName || "appearance";
    document.querySelectorAll(".settings-tab").forEach((btn) => {
      const isActive = btn.dataset.settingsTab === target;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    document.querySelectorAll(".settings-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `settings-panel-${target}`);
    });
  }

  function updateFolderBanner() {
    const banner = document.getElementById("folder-reconnect-banner");
    const textEl = document.getElementById("folder-reconnect-text");
    if (!banner) return;
    const expected = localStorage.getItem(FOLDER_EXPECTED_KEY);
    const shouldShow = Boolean(expected && !ui.dirHandle && !ui.folderBannerDismissed);
    banner.classList.toggle("hidden", !shouldShow);
    if (shouldShow && textEl) {
      textEl.textContent = `Data folder "${expected}" is disconnected. Reconnect before editing to avoid overwriting local changes.`;
    }
  }

  function forgetSavedFolder() {
    localStorage.removeItem(FOLDER_EXPECTED_KEY);
    clearSavedFolderHandle();
    ui.dirHandle = null;
    ui.folderBannerDismissed = false;
    const btn = document.getElementById("btn-connect-folder");
    const statusText = document.getElementById("sidebar-folder-status");
    if (btn) btn.classList.remove("connected");
    if (statusText) statusText.textContent = "Local only · Connect folder";
    updateFolderBanner();
    renderSettings();
  }

  function openJiraSettings() {
    switchView("settings");
    switchSettingsTab("jira");
    els.jiraBaseUrl?.focus();
  }

  function saveJiraConfigFromInputs() {
    jiraState.config = {
      ...(jiraState.config || {}),
      baseUrl: (els.jiraBaseUrl?.value || "").trim().replace(/\/+$/, ""),
      apiMode: els.jiraApiVersion?.value || "v2-token",
      defaultProject: (els.jiraDefaultProject?.value || "").trim().toUpperCase(),
      jql: (els.jiraJql?.value || "").trim() || "assignee = currentUser() ORDER BY updated DESC",
      email: (els.jiraEmail?.value || "").trim(),
      token: (els.jiraToken?.value || "").trim(),
    };
    persistJira();
  }

  async function syncJiraNow() {
    if (!jiraState.config?.baseUrl) {
      openJiraSettings();
      if (els.jiraFetchError) {
        els.jiraFetchError.textContent = "Enter your Jira Base URL to sync.";
      }
      return;
    }
    renderSettings();
    await fetchJiraDirect();
  }

  function extractPiSpanFromJiraItem(item) {
    const f = item?.fields || {};
    const directStart = item?.start ? normalizeSpanInput(String(item.start)) : "";
    const directEnd = item?.end ? normalizeSpanInput(String(item.end), directStart) : "";
    if (directStart || directEnd) {
      return { start: directStart || directEnd, end: directEnd || directStart };
    }
    if (item?.pi) {
      const piNorm = normalizeSpanInput(String(item.pi));
      return { start: piNorm, end: piNorm };
    }
    const candidates = [
      ...(Array.isArray(f.fixVersions) ? f.fixVersions.map((v) => v?.name || "") : []),
      ...(Array.isArray(f.labels) ? f.labels : []),
      ...(Array.isArray(item?.fixVersions) ? item.fixVersions.map((v) => (typeof v === "string" ? v : v?.name || "")) : []),
    ];
    const piMatches = [];
    for (const raw of candidates) {
      const m = String(raw).match(/(?:^|[^0-9])(\d{2}\.\d)(?:$|[^0-9])/);
      if (m) piMatches.push(`PI ${m[1]}`);
    }
    if (piMatches.length > 0) {
      return { start: piMatches[0], end: piMatches[piMatches.length - 1] };
    }
    return { start: "", end: "" };
  }

  function syncJiraEpicsToIntents() {
    if (!Array.isArray(jiraState?.issues) || !Array.isArray(state?.intents)) return;
    const jiraByKey = new Map(jiraState.issues.map((iss) => [String(iss.key || "").toUpperCase(), iss]));
    let changed = false;

    state.intents.forEach((intent) => {
      if (!Array.isArray(intent.epics) || intent.epics.length === 0) return;
      const list = normalizeEpicsList(intent.epics);
      list.forEach((ep) => {
        const live = jiraByKey.get(ep.key);
        if (!live) return;
        if (live.summary && live.summary !== ep.summary) {
          ep.summary = live.summary;
          changed = true;
        }
        if (live.start || live.end) {
          const nextStart = live.start || live.end;
          const nextEnd = live.end || live.start;
          if (ep.start !== nextStart || ep.end !== nextEnd) {
            ep.start = nextStart;
            ep.end = nextEnd;
            changed = true;
          }
        }
      });
      intent.epics = list;
    });

    if (changed) {
      persistState();
      render();
    }
  }

  function normalizeJiraPayload(parsed) {
    const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.issues) ? parsed.issues : null;
    if (!rawList) {
      throw new Error("Expected a Jira REST response ({ issues: [...] }) or an array of issues.");
    }
    const base = (jiraState.config?.baseUrl || "").replace(/\/+$/, "");

    return rawList.map((item) => {
      const span = extractPiSpanFromJiraItem(item);
      if (item.fields) {
        const f = item.fields;
        const catKey = (f.status?.statusCategory?.key || "").toLowerCase();
        return {
          key: item.key || "",
          summary: f.summary || "",
          type: f.issuetype?.name || "Task",
          status: f.status?.name || "To Do",
          statusCategory: catKey === "indeterminate" ? "inprogress" : catKey === "done" ? "done" : "todo",
          assignee: f.assignee?.displayName || "Unassigned",
          priority: f.priority?.name || "",
          start: span.start,
          end: span.end,
          url: base && item.key ? `${base}/browse/${item.key}` : "",
        };
      }
      const statusLower = String(item.status || "").toLowerCase();
      const cat = item.statusCategory ||
        (statusLower.includes("progress") || statusLower.includes("review") ? "inprogress" :
          statusLower.includes("done") || statusLower.includes("closed") ? "done" : "todo");
      return {
        key: item.key || "",
        summary: item.summary || item.title || "",
        type: item.type || "Task",
        status: item.status || "To Do",
        statusCategory: cat,
        assignee: item.assignee || "Unassigned",
        priority: item.priority || "",
        start: span.start,
        end: span.end,
        url: item.url || (base && item.key ? `${base}/browse/${item.key}` : ""),
      };
    });
  }

  async function fetchJiraDirect() {
    saveJiraConfigFromInputs();
    const { baseUrl, apiMode, jql, email, token } = jiraState.config;

    if (!baseUrl) {
      if (els.jiraFetchError) els.jiraFetchError.textContent = "Enter your Jira Base URL.";
      return;
    }

    if (els.jiraFetchError) els.jiraFetchError.textContent = "Fetching...";
    if (els.jiraSyncStatus) els.jiraSyncStatus.textContent = "Syncing...";
    const headers = { Accept: "application/json" };
    const fetchOpts = { method: "GET", headers };

    if (apiMode === "v3-cloud") {
      if (!email || !token) {
        if (els.jiraFetchError) els.jiraFetchError.textContent = "Cloud mode requires Email and API Token.";
        return;
      }
      headers.Authorization = "Basic " + btoa(`${email}:${token}`);
    } else if (apiMode === "v2-token") {
      if (!token) {
        if (els.jiraFetchError) els.jiraFetchError.textContent = "Bearer PAT mode requires a token.";
        return;
      }
      headers.Authorization = `Bearer ${token}`;
    } else {
      fetchOpts.credentials = "include";
    }

    const endpoint = apiMode === "v3-cloud"
      ? `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,status,issuetype,priority,assignee,fixVersions,labels`
      : `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,status,issuetype,priority,assignee,fixVersions,labels`;

    try {
      const res = await fetch(endpoint, fetchOpts);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const data = await res.json();
      jiraState.issues = normalizeJiraPayload(data);
      jiraState.lastSyncedAt = new Date().toISOString();
      jiraState.syncSource = "Direct API";
      persistJira();
      syncJiraEpicsToIntents();
      renderJira();
      if (els.jiraFetchError) {
        els.jiraFetchError.textContent = `Synced ${jiraState.issues.length} issues ✓`;
      }
    } catch (err) {
      if (els.jiraFetchError) {
        els.jiraFetchError.textContent = `Fetch failed (${err.message}). If blocked by CORS, use Import jira.json.`;
      }
      renderJira();
    }
  }

  function handleJiraFileImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        jiraState.issues = normalizeJiraPayload(JSON.parse(reader.result));
        jiraState.lastSyncedAt = new Date().toISOString();
        jiraState.syncSource = file.name;
        persistJira();
        syncJiraEpicsToIntents();
        renderJira();
        if (els.jiraFetchError) {
          els.jiraFetchError.textContent = `Imported ${jiraState.issues.length} issues from ${file.name} ✓`;
        }
      } catch (err) {
        if (els.jiraFetchError) els.jiraFetchError.textContent = "Invalid jira.json: " + err.message;
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function openJiraCreateModal(issueType = "Story", opts = {}) {
    const modal = document.getElementById("jira-create-modal");
    if (!modal) return;
    ui.creatingEpicForIntentId = issueType === "Epic" && opts.intentId ? opts.intentId : null;
    const projectKey = (jiraState.config?.defaultProject || "BILL").toUpperCase();
    document.getElementById("jira-create-title").textContent = `Create ${issueType} (${projectKey})`;
    document.getElementById("jira-create-type").value = issueType;
    document.getElementById("jira-create-summary").value = "";
    document.getElementById("jira-create-desc").value = "";
    const statusEl = document.getElementById("jira-create-status");
    const hasLiveConfig = Boolean(jiraState.config?.baseUrl && jiraState.syncSource !== "Mock (throwaway)");
    const targetIntent = ui.creatingEpicForIntentId
      ? state.intents.find((i) => i.id === ui.creatingEpicForIntentId)
      : null;
    if (targetIntent) {
      statusEl.textContent = hasLiveConfig
        ? `Will link to: ${targetIntent.title}`
        : `Mock mode: will add locally & link to "${targetIntent.title}"`;
    } else {
      statusEl.textContent = hasLiveConfig ? "" : "Mock mode: will add issue locally";
    }
    modal.classList.remove("hidden");
    document.getElementById("jira-create-summary").focus();
  }

  async function submitJiraCreate(e) {
    e.preventDefault();
    const type = document.getElementById("jira-create-type").value;
    const projectKey = (jiraState.config?.defaultProject || "BILL").toUpperCase();
    const priority = document.getElementById("jira-create-priority").value;
    const summary = document.getElementById("jira-create-summary").value.trim();
    const description = document.getElementById("jira-create-desc").value.trim();
    const statusEl = document.getElementById("jira-create-status");
    if (!summary) return;

    const cfg = jiraState.config || {};
    const baseUrl = (cfg.baseUrl || "").replace(/\/+$/, "");

    // Mocked connection if no live baseUrl or currently using Mock data
    if (!baseUrl || jiraState.syncSource === "Mock (throwaway)") {
      const nextNum = 420 + jiraState.issues.length + 1;
      const key = `${projectKey}-${nextNum}`;
      jiraState.issues.unshift({
        key,
        summary,
        description,
        type,
        status: "To Do",
        statusCategory: "todo",
        assignee: "You",
        priority,
        url: "",
      });
      jiraState.lastSyncedAt = new Date().toISOString();
      jiraState.syncSource = "Mock (throwaway)";
      persistJira();
      renderJira();
      if (type === "Epic" && ui.creatingEpicForIntentId) {
        assignEpicToIntent(ui.creatingEpicForIntentId, { key, summary });
        ui.creatingEpicForIntentId = null;
      }
      document.getElementById("jira-create-modal")?.classList.add("hidden");
      if (els.jiraSyncStatus) {
        els.jiraSyncStatus.textContent = `Created ${key} (Mock) ✓`;
      }
      return;
    }

    // Live Jira REST API attempt (v2 Server/DC or v3 Cloud)
    statusEl.textContent = "Creating in Jira...";
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    const fetchOpts = { method: "POST", headers };
    if (cfg.apiMode === "v3-cloud") {
      headers.Authorization = "Basic " + btoa(`${cfg.email}:${cfg.token}`);
    } else if (cfg.apiMode === "v2-token") {
      headers.Authorization = `Bearer ${cfg.token}`;
    } else {
      fetchOpts.credentials = "include";
    }

    const endpoint = cfg.apiMode === "v3-cloud"
      ? `${baseUrl}/rest/api/3/issue`
      : `${baseUrl}/rest/api/2/issue`;

    fetchOpts.body = JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary,
        description,
        issuetype: { name: type },
        priority: { name: priority },
      },
    });

    try {
      const res = await fetch(endpoint, fetchOpts);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const created = await res.json();
      const key = created.key || `${projectKey}-NEW`;
      jiraState.issues.unshift({
        key,
        summary,
        type,
        status: "To Do",
        statusCategory: "todo",
        assignee: "You",
        priority,
        url: `${baseUrl}/browse/${key}`,
      });
      jiraState.lastSyncedAt = new Date().toISOString();
      persistJira();
      renderJira();
      if (type === "Epic" && ui.creatingEpicForIntentId) {
        assignEpicToIntent(ui.creatingEpicForIntentId, { key, summary });
        ui.creatingEpicForIntentId = null;
      }
      document.getElementById("jira-create-modal")?.classList.add("hidden");
    } catch (err) {
      statusEl.textContent = `Failed (${err.message}).`;
    }
  }

  function getKnownEpics() {
    const map = new Map();
    jiraState.issues
      .filter((i) => /epic/i.test(i.type || ""))
      .forEach((i) => map.set(i.key, { key: i.key, summary: i.summary, status: i.status || "In Progress" }));
    [...SAMPLE_PI_EPICS.current, ...SAMPLE_PI_EPICS.next, ...SAMPLE_PI_EPICS.other].forEach((ep) => {
      if (!map.has(ep.key)) {
        map.set(ep.key, { key: ep.key, summary: ep.summary, status: ep.status || "In Progress" });
      }
    });
    return Array.from(map.values());
  }

  function getKnownStories() {
    return jiraState.issues
      .filter((i) => !/epic/i.test(i.type || ""))
      .map((i) => ({ key: i.key, summary: i.summary, status: i.status || "To Do", type: i.type || "Story" }));
  }

  function openJiraStatusModal(kind = "Epic") {
    const modal = document.getElementById("jira-epic-status-modal");
    const select = document.getElementById("jira-epic-select");
    const statusSelect = document.getElementById("jira-epic-new-status");
    const submitBtn = document.getElementById("btn-submit-jira-epic-status");
    if (!modal || !select || !statusSelect) return;

    const isStory = kind === "Story";
    modal.dataset.statusKind = kind;
    document.getElementById("jira-epic-status-title").textContent = isStory ? "Update Story Status" : "Update Epic Status";
    const targetLabel = document.getElementById("jira-status-target-label");
    if (targetLabel) targetLabel.textContent = isStory ? "Story" : "Epic";

    const items = isStory ? getKnownStories() : getKnownEpics();
    if (!items.length) {
      select.innerHTML = `<option value="">No stories loaded — sync Jira or load mock data</option>`;
      if (submitBtn) submitBtn.disabled = true;
    } else {
      select.innerHTML = items
        .map((it) => `<option value="${escapeHtml(it.key)}">${escapeHtml(it.key)} — ${escapeHtml(it.summary)}</option>`)
        .join("");
      if (submitBtn) submitBtn.disabled = false;
    }

    const statusOptions = isStory
      ? ["To Do", "In Progress", "Biz Review", "Blocked", "Done"]
      : ["Backlog", "Refinement", "Ready", "In Progress", "In Review", "Accepted"];
    statusSelect.innerHTML = statusOptions
      .map((st) => `<option value="${st}"${st === "In Progress" ? " selected" : ""}>${st}</option>`)
      .join("");

    document.getElementById("jira-epic-comment").value = "";
    const msgEl = document.getElementById("jira-epic-status-msg");
    const hasLiveConfig = Boolean(jiraState.config?.baseUrl && jiraState.syncSource !== "Mock (throwaway)");
    msgEl.textContent = hasLiveConfig ? "" : "Mock mode: will update locally";
    modal.classList.remove("hidden");
    select.focus();
  }

  async function submitJiraEpicStatus(e) {
    e.preventDefault();
    const key = document.getElementById("jira-epic-select")?.value;
    const newStatus = document.getElementById("jira-epic-new-status")?.value;
    const comment = (document.getElementById("jira-epic-comment")?.value || "").trim();
    const msgEl = document.getElementById("jira-epic-status-msg");
    if (!key || !newStatus) return;

    const statusLower = newStatus.toLowerCase();
    const newCat = statusLower === "accepted" || statusLower.includes("done")
      ? "done"
      : ["backlog", "refinement", "ready", "to do"].includes(statusLower)
        ? "todo"
        : "inprogress";
    const kind = document.getElementById("jira-epic-status-modal")?.dataset.statusKind || "Epic";

    const cfg = jiraState.config || {};
    const baseUrl = (cfg.baseUrl || "").replace(/\/+$/, "");

    if (!baseUrl || jiraState.syncSource === "Mock (throwaway)") {
      const existing = jiraState.issues.find((i) => i.key === key);
      if (existing) {
        existing.status = newStatus;
        existing.statusCategory = newCat;
      } else {
        const epicMeta = getKnownEpics().find((ep) => ep.key === key);
        jiraState.issues.unshift({
          key,
          summary: epicMeta?.summary || key,
          type: kind,
          status: newStatus,
          statusCategory: newCat,
          assignee: "You",
          priority: "Medium",
          url: "",
        });
      }
      jiraState.lastSyncedAt = new Date().toISOString();
      jiraState.syncSource = "Mock (throwaway)";
      persistJira();
      renderJira();
      document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
      if (els.jiraSyncStatus) {
        els.jiraSyncStatus.textContent = `Updated ${key} → ${newStatus} (Mock) ✓`;
      }
      return;
    }

    msgEl.textContent = "Updating in Jira...";
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    const fetchOpts = { headers };
    if (cfg.apiMode === "v3-cloud") {
      headers.Authorization = "Basic " + btoa(`${cfg.email}:${cfg.token}`);
    } else if (cfg.apiMode === "v2-token") {
      headers.Authorization = `Bearer ${cfg.token}`;
    } else {
      fetchOpts.credentials = "include";
    }

    const apiPrefix = cfg.apiMode === "v3-cloud" ? "3" : "2";
    const transUrl = `${baseUrl}/rest/api/${apiPrefix}/issue/${encodeURIComponent(key)}/transitions`;

    try {
      const trRes = await fetch(transUrl, { ...fetchOpts, method: "GET" });
      if (!trRes.ok) throw new Error(`HTTP ${trRes.status} ${trRes.statusText}`);
      const trData = await trRes.json();
      const match = (trData.transitions || []).find(
        (t) => (t.name || "").toLowerCase() === statusLower || (t.to?.name || "").toLowerCase() === statusLower
      );
      if (!match) {
        throw new Error(`No transition found for "${newStatus}"`);
      }

      const postRes = await fetch(transUrl, {
        ...fetchOpts,
        method: "POST",
        body: JSON.stringify({ transition: { id: match.id } }),
      });
      if (!postRes.ok) throw new Error(`HTTP ${postRes.status} ${postRes.statusText}`);

      if (comment) {
        const commentUrl = `${baseUrl}/rest/api/${apiPrefix}/issue/${encodeURIComponent(key)}/comment`;
        const commentBody = cfg.apiMode === "v3-cloud"
          ? { body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }] } }
          : { body: comment };
        await fetch(commentUrl, { ...fetchOpts, method: "POST", body: JSON.stringify(commentBody) });
      }

      const existing = jiraState.issues.find((i) => i.key === key);
      if (existing) {
        existing.status = newStatus;
        existing.statusCategory = newCat;
      }
      jiraState.lastSyncedAt = new Date().toISOString();
      persistJira();
      renderJira();
      document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
      if (els.jiraSyncStatus) {
        els.jiraSyncStatus.textContent = `Updated ${key} → ${newStatus} ✓`;
      }
    } catch (err) {
      msgEl.textContent = `Failed (${err.message}).`;
    }
  }

  function loadThrowawayJiraMock() {
    jiraState.issues = [
      { key: "BILL-412", summary: "Token retention policy sign-off with Security", type: "Story", status: "Blocked", statusCategory: "inprogress", assignee: "Alex Chen", priority: "Highest", url: "" },
      { key: "BILL-418", summary: "Self-serve invoice PDF export endpoint", type: "Story", status: "In Progress", statusCategory: "inprogress", assignee: "Maya Patel", priority: "High", url: "" },
      { key: "PLAT-903", summary: "API Gateway p99 latency alert thresholds", type: "Task", status: "In Review", statusCategory: "inprogress", assignee: "Jordan Lee", priority: "High", url: "" },
      { key: "GROW-215", summary: "Zero-touch workspace provisioning flow", type: "Epic", status: "In Business Review", statusCategory: "inprogress", assignee: "You", priority: "Medium", url: "" },
      { key: "CORE-104", summary: "Audit log retention schema migration", type: "Bug", status: "To Do", statusCategory: "todo", assignee: "Unassigned", priority: "High", url: "" },
      { key: "CORE-109", summary: "SSO session timeout edge case on Island", type: "Bug", status: "To Do", statusCategory: "todo", assignee: "Unassigned", priority: "Medium", url: "" },
      { key: "BILL-390", summary: "Stripe webhook idempotency hardening", type: "Story", status: "Done", statusCategory: "done", assignee: "Alex Chen", priority: "High", url: "" },
    ];
    jiraState.sprintEndDate = jiraState.sprintEndDate || getLocalDateStr(5);
    jiraState.lastSyncedAt = new Date().toISOString();
    jiraState.syncSource = "Mock (throwaway)";
    persistJira();
    renderJira();
  }

  function renderJiraKeyEl(key) {
    const base = (jiraState.config?.baseUrl || "").replace(/\/+$/, "");
    const safeKey = escapeHtml(key || "");
    if (base && key) {
      const href = `${escapeHtml(base)}/browse/${encodeURIComponent(key)}`;
      return `<a class="jira-mini-key" href="${href}" target="_blank" rel="noopener noreferrer" title="Open ${safeKey} in Jira">${safeKey}</a>`;
    }
    return `<span class="jira-mini-key" title="Configure Jira Base URL in Settings to open">${safeKey}</span>`;
  }

  function renderEpicWidget(bodyId, countId, epics, query) {
    const bodyEl = document.getElementById(bodyId);
    const countEl = document.getElementById(countId);
    const filtered = query
      ? epics.filter((ep) => `${ep.key} ${ep.summary} ${ep.priority}`.toLowerCase().includes(query))
      : epics;
    if (countEl) countEl.textContent = filtered.length;
    if (!bodyEl) return;
    if (!filtered.length) {
      bodyEl.innerHTML = `<p class="muted">No matching epics.</p>`;
      return;
    }
    const prioClass = (p) => `prio-${String(p || "low").toLowerCase()}`;
    bodyEl.innerHTML = `<ul class="jira-mini-list">` +
      filtered.map((ep) =>
        `<li>` +
        `${renderJiraKeyEl(ep.key)}` +
        `<span class="jira-mini-summary">${escapeHtml(ep.summary)}</span>` +
        `<span class="jira-epic-prio ${prioClass(ep.priority)}">${escapeHtml(ep.priority)}</span>` +
        `</li>`
      ).join("") +
      `</ul>`;
  }

  function renderJira() {
    if (els.jiraSyncStatus) {
      if (jiraState.lastSyncedAt) {
        const t = new Date(jiraState.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        els.jiraSyncStatus.textContent = `${jiraState.syncSource || "Synced"} · ${t}`;
      } else {
        els.jiraSyncStatus.textContent = "Not synced";
      }
    }

    const issues = jiraState.issues;
    const stories = issues.filter((i) => !/epic/i.test(i.type));
    const isBizReview = (i) => /biz\s*review|business\s*review/i.test(i.status || "");
    const todoCount = stories.filter((i) => i.statusCategory === "todo" && !isBizReview(i)).length;
    const bizReviewCount = stories.filter((i) => isBizReview(i) && i.statusCategory !== "done").length;
    const progCount = stories.filter((i) => i.statusCategory === "inprogress" && !isBizReview(i)).length;
    const doneCount = stories.filter((i) => i.statusCategory === "done").length;

    const pTodo = document.getElementById("pulse-todo");
    const pInProg = document.getElementById("pulse-inprog");
    const pBizReview = document.getElementById("pulse-biz-review");
    const pDone = document.getElementById("pulse-done");
    if (pTodo) pTodo.textContent = todoCount;
    if (pInProg) pInProg.textContent = progCount;
    if (pBizReview) pBizReview.textContent = bizReviewCount;
    if (pDone) pDone.textContent = doneCount;

    const currentSprint = getCurrentSprint();
    const sprintLabelEl = document.getElementById("jira-sprint-label");
    if (sprintLabelEl) {
      sprintLabelEl.textContent = currentSprint ? `· ${currentSprint.label}` : "";
    }
    const curPiLabelEl = document.getElementById("jira-current-pi-label");
    if (curPiLabelEl) {
      curPiLabelEl.textContent = currentSprint ? `· PI ${currentSprint.pi}` : "";
    }
    const nextPiSprint = currentSprint
      ? piCalendar.find((s) => s.startDate > currentSprint.endDate && s.pi !== currentSprint.pi)
      : null;
    const nextPiLabelEl = document.getElementById("jira-next-pi-label");
    if (nextPiLabelEl) {
      nextPiLabelEl.textContent = nextPiSprint ? `· PI ${nextPiSprint.pi}` : "";
    }

    const effectiveEndDate = currentSprint?.endDate || jiraState.sprintEndDate || "";
    const daysBadge = document.getElementById("jira-sprint-days");
    if (daysBadge) {
      if (effectiveEndDate) {
        const today = new Date(getLocalDateStr(0) + "T00:00:00");
        const end = new Date(effectiveEndDate + "T00:00:00");
        const diff = Math.round((end - today) / (1000 * 60 * 60 * 24));
        daysBadge.textContent = diff === 1 ? "1 day left" : `${diff} days left`;
      } else {
        daysBadge.textContent = "-- days left";
      }
    }

    const timeMetaEl = document.getElementById("pulse-time-meta");
    const timeFillEl = document.getElementById("pulse-time-fill");
    if (timeMetaEl && timeFillEl) {
      if (currentSprint) {
        const todayDt = new Date(getLocalDateStr(0) + "T00:00:00");
        const startDt = new Date(currentSprint.startDate + "T00:00:00");
        const endDt = new Date(currentSprint.endDate + "T00:00:00");
        const totalDays = Math.max(1, Math.round((endDt - startDt) / (1000 * 60 * 60 * 24)) + 1);
        const elapsedDays = Math.min(totalDays, Math.max(1, Math.round((todayDt - startDt) / (1000 * 60 * 60 * 24)) + 1));
        const timePct = Math.round((elapsedDays / totalDays) * 100);
        const fmtShort = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
        timeMetaEl.textContent = `Day ${elapsedDays} of ${totalDays} (${fmtShort(startDt)} → ${fmtShort(endDt)})`;
        timeFillEl.style.width = `${timePct}%`;
      } else {
        timeMetaEl.textContent = "--";
        timeFillEl.style.width = "0%";
      }
    }

    const workMetaEl = document.getElementById("pulse-work-meta");
    const workFillEl = document.getElementById("pulse-work-fill");
    if (workMetaEl && workFillEl) {
      const totalStories = stories.length;
      const workPct = totalStories ? Math.round((doneCount / totalStories) * 100) : 0;
      workMetaEl.textContent = `${doneCount} / ${totalStories} done (${workPct}%)`;
      workFillEl.style.width = `${workPct}%`;
    }

    const jiraQuery = ui.activeView === "jira" ? ui.searchQuery : "";
    renderEpicWidget("jira-widget-current-pi", "jira-current-pi-count", SAMPLE_PI_EPICS.current, jiraQuery);
    renderEpicWidget("jira-widget-next-pi", "jira-next-pi-count", SAMPLE_PI_EPICS.next, jiraQuery);
    renderEpicWidget("jira-widget-other-epics", "jira-other-epics-count", SAMPLE_PI_EPICS.other, jiraQuery);

    const blocked = issues.filter((i) => {
      if (!/block|flag|imped/i.test(i.status)) return false;
      if (!jiraQuery) return true;
      return `${i.key} ${i.summary} ${i.assignee}`.toLowerCase().includes(jiraQuery);
    });
    const blockedCountEl = document.getElementById("jira-blocked-count");
    if (blockedCountEl) blockedCountEl.textContent = blocked.length;

    const blockedEl = document.getElementById("jira-widget-blocked");
    if (blockedEl) {
      if (!blocked.length) {
        blockedEl.innerHTML = `<p class="muted">No blocked or flagged tickets.</p>`;
      } else {
        blockedEl.innerHTML = `<ul class="jira-mini-list">` +
          blocked.map((i) =>
            `<li>${renderJiraKeyEl(i.key)}<span class="jira-mini-summary">${escapeHtml(i.summary)}</span></li>`
          ).join("") +
          `</ul>`;
      }
    }
  }

  // PI / Sprint Calendar
  async function loadPiCalendar() {
    try {
      const res = await fetch("pi-calendar.json");
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.sprints)) {
        piCalendar = data.sprints;
        ensureCustomRangeDefaults();
        populateCustomSelects();
        renderJira();
        if (ui.activeView === "roadmap") {
          syncRoadmapControls();
          renderRoadmap();
        }
      }
    } catch {
      // Ignore fetch errors (e.g. file:// origin); manual sprintEndDate still works
    }
  }

  function getCurrentSprint(todayStr = getLocalDateStr(0)) {
    if (!piCalendar.length) return null;
    return piCalendar.find((s) => s.startDate <= todayStr && todayStr <= s.endDate) || null;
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
      "not-started": "Not Started",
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
