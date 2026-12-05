/**
 * @fileoverview Application bootstrap: wires cross-module hooks, hydrates stores,
 * binds global shell/plane events, and invokes `CockpitEnv.onInit`.
 *
 * Guidelines & Agent Considerations:
 * - This is the only module that should import across all layers (`core/`, `integrations/`,
 *   `ui/`, and `planes/`). Avoid importing `main.js` from any other module.
 * - Cross-plane callbacks (e.g. `registerNavigationHooks`, `registerFolderSyncHooks`,
 *   `registerJiraHooks`) are wired here to prevent circular imports between planes and core/UI.
 * - When adding a new plane or global modal, register its `bind*Events()` here and its
 *   renderer in `registerNavigationHooks(...)`.
 */

import { ENV, resolveAssetUrl, readDomainStorage, writeDomainStorage, applyEnvironmentUi } from "./core/env.js";
import { loadJiraAdapter } from "./core/adapterLoader.js";
import { store, ui, els, THEME_KEY, VIEW_KEY, PROFILE_STORAGE_KEY, saveViewPrefs } from "./core/state.js";
import { getLocalDateStr, downloadJson } from "./core/utils.js";
import { closeMediaLightbox } from "./core/media.js";
import { closeConfirmDeleteModal } from "./core/confirmModal.js";
import {
  registerFolderSyncHooks,
  updateFolderBanner,
  forgetSavedFolder,
  tryAutoReconnectFolder,
  reconnectOrPickFolder,
  connectLocalFolder,
} from "./core/folderSync.js";
const { normalizeJiraPayload } = await loadJiraAdapter();
import {
  registerNavigationHooks,
  DEFAULT_VIEW,
  parseHashRoute,
  syncViewFromHash,
  switchView,
  render,
  applySavedTheme,
  setTheme,
  switchSettingsTab,
  renderSettings,
} from "./ui/navigation.js";
import { registerCommandActions, openCmdPalette, renderCmdList } from "./ui/commandPalette.js";
import {
  loadState,
  persistState,
  exportJsonFile,
  normalizeImportedJson,
  openRawJsonModal,
  applyRawJson,
} from "./planes/intent/intentStore.js";
import {
  registerIntentListHooks,
  renderQuarterFilters,
  syncIntentControls,
  renderIntentList,
  bindIntentListEvents,
} from "./planes/intent/intentList.js";
import {
  registerInspectorCallbacks,
  renderInspector,
  assignEpicToIntent,
  syncJiraEpicsToIntents,
  flushPendingIntentSave,
  startNewIntent,
  bindInspectorEvents,
} from "./planes/intent/intentInspector.js";
import {
  registerRoadmapIntentSaver,
  ensureCustomRangeDefaults,
  populateCustomSelects,
  syncRoadmapControls,
  renderRoadmap,
  bindRoadmapEvents,
} from "./planes/roadmap.js";
import { registerTodosNoteOpener, loadTodos, persistTodos, addTodo, renderTodos, bindTodoEvents } from "./planes/todos.js";
import {
  loadNotes,
  persistNotes,
  addMeetingNote,
  renderNotesList,
  renderNoteEditor,
  unwrapNoteSearchHighlights,
  highlightNoteEditorMatches,
  flushPendingNoteSave,
  openNoteById,
  registerNotesDiscoveryOpener,
  registerNotesDiscoveryViewer,
  createNoteFromDiscoveryBacklog,
  getNoteContentById,
  hasNoteById,
  linkNoteToDiscovery,
  unlinkNoteDiscovery,
  bindNotesEvents,
} from "./planes/notes.js";
import {
  registerJiraHooks,
  loadJira,
  persistJira,
  syncJiraNow,
  openJiraCreateModal,
  openJiraStatusModal,
  renderJira,
  bindJiraEvents,
} from "./planes/jira.js";
import {
  loadDiscovery,
  hydrateDiscoveryFromServer,
  persistDiscovery,
  normalizeDiscoveryState,
  registerDiscoveryHooks,
  openDiscoveryModal,
  openDiscoveryFromNote,
  openDiscoveryById,
  closeDiscoveryModals,
  renderDiscovery,
  bindDiscoveryEvents,
} from "./planes/discovery.js";
import {
  loadProblems,
  hydrateProblemsFromServer,
  registerOpportunitiesHooks,
  renderOpportunities,
  bindOpportunitiesEvents,
} from "./planes/opportunities.js";

function loadProfile() {
  try {
    const parsed = readDomainStorage("profile", PROFILE_STORAGE_KEY);
    if (parsed && typeof parsed === "object") {
      return {
        team: typeof parsed.team === "string" ? parsed.team : "",
      };
    }
  } catch (err) {
    console.warn("Could not parse profile settings:", err);
  }
  return { team: "" };
}

function saveProfile() {
  writeDomainStorage("profile", store.profileState, PROFILE_STORAGE_KEY);
}

function renderDate() {
  const now = new Date();
  els.todayDate.textContent = now.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

async function loadPiCalendar() {
  try {
    const url = ENV.piCalendarUrl || resolveAssetUrl("reference-data/pi-calendar.json");
    const res = await fetch(url);
    if (!res.ok) return;
    if (res.headers.get("X-Cockpit-Data-Api") === "1") {
      ui.hasDataServer = true;
      hydrateDiscoveryFromServer();
      hydrateProblemsFromServer();
    }
    const data = await res.json();
    if (data && Array.isArray(data.sprints)) {
      store.piCalendar = data.sprints;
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

function wireModuleHooks() {
  registerNavigationHooks({
    renderIntentList,
    renderInspector,
    renderRoadmap,
    renderTodos,
    renderNotesList,
    renderNoteEditor,
    renderDiscovery,
    renderOpportunities,
    renderJira,
    syncRoadmapControls,
    flushPendingIntentSave,
    flushPendingNoteSave,
    unwrapNoteSearchHighlights,
  });

  registerFolderSyncHooks({
    normalizeImportedJson,
    normalizeDiscoveryState,
    normalizeJiraPayload: (parsed) => normalizeJiraPayload(parsed, store.jiraState.config?.baseUrl || ""),
    persistState,
    persistTodos,
    persistNotes,
    persistDiscovery,
    persistJira,
    render,
    renderJira,
    renderSettings,
  });

  registerCommandActions({
    syncJiraNow,
    openJiraStatusModal,
    startNewIntent,
    addTodo,
    addMeetingNote,
    openDiscoveryModal,
    exportJsonFile,
    openRawJsonModal,
  });

  registerIntentListHooks({
    flushPendingIntentSave,
    renderInspector,
  });

  registerInspectorCallbacks({
    renderRoadmap,
    openJiraCreateModal,
  });

  registerRoadmapIntentSaver(persistState);
  registerTodosNoteOpener(openNoteById);
  registerNotesDiscoveryOpener(openDiscoveryFromNote);
  registerNotesDiscoveryViewer(openDiscoveryById);
  registerDiscoveryHooks({
    hasNoteById,
    openNoteById,
    createNoteFromDiscoveryBacklog,
    getNoteContentById,
    linkNoteToDiscovery,
    unlinkNoteDiscovery,
    switchToDiscovery: () => switchView("discovery"),
  });

  registerOpportunitiesHooks({
    openDiscoveryById,
  });

  registerJiraHooks({
    syncJiraEpicsToIntents,
    assignEpicToIntent,
  });
}

function bindGlobalEvents() {
  els.navItems.forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  els.focusInput.addEventListener("input", () => {
    store.state.operatingFocus = els.focusInput.value;
    persistState();
  });

  els.searchInput.addEventListener("input", () => {
    ui.searchQuery = els.searchInput.value.trim().toLowerCase();
    if (ui.activeView === "todos") {
      renderTodos();
    } else if (ui.activeView === "notes") {
      renderNotesList();
      highlightNoteEditorMatches(true);
    } else if (ui.activeView === "discovery") {
      renderDiscovery();
    } else if (ui.activeView === "opportunities") {
      renderOpportunities();
    } else if (ui.activeView === "jira") {
      renderJira();
    } else if (ui.activeView === "roadmap") {
      renderRoadmap();
    } else {
      renderIntentList();
    }
  });

  document.querySelectorAll("[data-pref-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.prefKey;
      const val = btn.dataset.prefVal === "true";
      if (!key || !(key in ui)) return;
      ui[key] = val;
      if (key === "intentGroupByProduct" && val) ui.intentGroupByStage = false;
      if (key === "intentGroupByStage" && val) ui.intentGroupByProduct = false;
      saveViewPrefs();
      syncIntentControls();
      syncRoadmapControls();
      renderSettings();
      renderIntentList();
      renderRoadmap();
    });
  });

  els.btnNewPrimary.addEventListener("click", () => {
    if (ui.activeView === "todos") {
      addTodo();
    } else if (ui.activeView === "notes") {
      addMeetingNote();
    } else if (ui.activeView === "discovery") {
      openDiscoveryModal();
    } else if (ui.activeView === "jira") {
      syncJiraNow();
    } else {
      startNewIntent();
    }
  });

  window.addEventListener("beforeunload", () => {
    flushPendingIntentSave();
    flushPendingNoteSave();
  });

  // Export & JSON Modal
  document.getElementById("btn-export-all")?.addEventListener("click", () => {
    downloadJson(`pm-cockpit-backup-${getLocalDateStr(0)}.json`, {
      exportedAt: new Date().toISOString(),
      intent: store.state,
      todos: store.todosState,
      notes: store.notesState,
      discovery: store.discoveryState,
      jira: store.jiraState,
    });
  });
  document.getElementById("btn-export-intents")?.addEventListener("click", exportJsonFile);
  document.getElementById("btn-export-todos")?.addEventListener("click", () => downloadJson("todos.json", store.todosState));
  document.getElementById("btn-export-notes")?.addEventListener("click", () => downloadJson("notes.json", store.notesState));
  document.getElementById("btn-export-discovery")?.addEventListener("click", () => downloadJson("discovery.json", store.discoveryState));
  document.getElementById("btn-close-json-modal").addEventListener("click", () => els.jsonModal.classList.add("hidden"));
  document.getElementById("btn-copy-raw-json").addEventListener("click", () => {
    navigator.clipboard?.writeText(els.rawJsonTextarea.value);
  });
  document.getElementById("btn-apply-raw-json").addEventListener("click", applyRawJson);

  // Folder Sync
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
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setTheme(btn.dataset.themeChoice);
    });
  });
  document.getElementById("btn-settings-connect-folder")?.addEventListener("click", connectLocalFolder);
  document.getElementById("btn-settings-forget-folder")?.addEventListener("click", forgetSavedFolder);
  const aboutTeamInput = document.getElementById("settings-about-team");
  aboutTeamInput?.addEventListener("input", () => {
    store.profileState.team = aboutTeamInput.value.trim();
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

  // Global Shortcuts & Modals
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
      closeDiscoveryModals();
      closeConfirmDeleteModal();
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

function hydrateAllStores() {
  store.state = loadState();
  store.todosState = loadTodos();
  store.notesState = loadNotes();
  store.discoveryState = loadDiscovery();
  store.problemsState = loadProblems();
  store.jiraState = loadJira();
  store.profileState = loadProfile();
  ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
  ui.selectedNoteId =
    store.notesState.notes.find((n) => n.date === getLocalDateStr(0))?.id ||
    store.notesState.notes[0]?.id ||
    null;
}

function init() {
  wireModuleHooks();
  hydrateAllStores();
  applySavedTheme();
  applyEnvironmentUi();
  renderDate();
  renderQuarterFilters();
  bindGlobalEvents();
  bindIntentListEvents();
  bindInspectorEvents();
  bindRoadmapEvents();
  bindTodoEvents();
  bindNotesEvents();
  bindDiscoveryEvents();
  bindOpportunitiesEvents();
  bindJiraEvents();
  syncIntentControls();
  syncRoadmapControls();
  render();
  updateFolderBanner();
  if (!ENV.capabilities || ENV.capabilities.folderSync !== false) {
    tryAutoReconnectFolder();
  }
  loadPiCalendar();
  const initialRoute = parseHashRoute(window.location.hash);
  switchView(initialRoute ? initialRoute.view : DEFAULT_VIEW, {
    replace: true,
    settingsTab: initialRoute?.settingsTab || null,
  });
  window.addEventListener("hashchange", syncViewFromHash);
  if (typeof ENV.onInit === "function") {
    try {
      ENV.onInit({
        env: ENV,
        getState: () => ({
          intent: store.state,
          todos: store.todosState,
          notes: store.notesState,
          discovery: store.discoveryState,
          problems: store.problemsState,
          jira: store.jiraState,
          profile: store.profileState,
        }),
        switchView,
        reloadAll: () => {
          hydrateAllStores();
          render();
          renderTodos();
          renderNotesList();
          renderDiscovery();
          renderOpportunities();
          renderJira();
        },
      });
    } catch (err) {
      console.warn("CockpitEnv.onInit failed:", err);
    }
  }
}

init();
