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

import { ENV, loadEnvFromServer, applyEnvironmentUi, isApiAvailable } from "./core/env.js";
await loadEnvFromServer();
import { loadJiraAdapter } from "./core/adapterLoader.js";
import { store, ui, els, THEME_KEY, VIEW_KEY, loadViewPrefs, saveViewPrefs, registerPrefsHooks, getBootState, setBootState } from "./core/state.js";
import { commandClient } from "./core/commandClient.js";
import { getLocalDateStr } from "./core/utils.js";
import { closeMediaLightbox } from "./core/media.js";
import { closeConfirmDeleteModal } from "./core/confirmModal.js";
const { normalizeJiraPayload, getPiCalendar } = await loadJiraAdapter();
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
import { bindPromptSettingsEvents, renderPromptSettings } from "./ui/promptSettings.js";
import {
  loadState,
  createIntentItem,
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
import {
  registerTodosNoteOpener,
  loadTodos,
  addTodo,
  renderTodos,
  highlightTodoById,
  bindTodoEvents,
} from "./planes/todos.js";
import { registerThisWeekHooks, renderThisWeek, bindThisWeekEvents } from "./planes/thisWeek.js";
import {
  loadNotes,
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
  syncJiraNow,
  openJiraCreateModal,
  openJiraStatusModal,
  renderJira,
  bindJiraEvents,
} from "./planes/jira.js";
import {
  loadDiscovery,
  hydrateDiscoveryFromServer,
  registerDiscoveryHooks,
  openDiscoveryModal,
  openDiscoveryFromNote,
  openDiscoveryById,
  highlightBacklogItemById,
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
  openProblemById,
  closeProblemModal,
} from "./planes/opportunities.js";
import {
  loadIdeas,
  registerIdeasHooks,
  renderIdeas,
  bindIdeasEvents,
  startIdeaFromProblem,
  openIdeaById,
} from "./planes/ideas.js";
import {
  loadObjectives,
  registerObjectivesHooks,
  renderObjectives,
  bindObjectivesEvents,
  createObjectiveFromPrompt,
  openObjectiveById,
  focusInTree,
} from "./planes/objectives.js";

async function loadPrompts() {
  try {
    const parsed = await commandClient.getCollection("prompts");
    if (parsed && typeof parsed === "object") {
      return {
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
        templates: parsed.templates && typeof parsed.templates === "object" ? parsed.templates : {},
      };
    }
  } catch (err) {
    console.warn("Could not load LLM prompts:", err);
  }
  return { updatedAt: "", templates: {} };
}

async function loadProfile() {
  try {
    const parsed = await commandClient.getCollection("profile");
    if (parsed && typeof parsed === "object") {
      return {
        name: typeof parsed.name === "string" ? parsed.name : "",
        sprintEndDate: typeof parsed.sprintEndDate === "string" ? parsed.sprintEndDate : "",
        team: typeof parsed.team === "string" ? parsed.team : "",
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    }
  } catch (err) {
    console.warn("Could not load profile settings:", err);
  }
  return { name: "", sprintEndDate: "", team: "", updatedAt: "" };
}

let profileSaveTimer = null;
let profileDirty = false;

async function saveProfile() {
  try {
    const updated = await commandClient.patchSingleton("profile", {
      name: store.profileState.name || "",
      sprintEndDate: store.profileState.sprintEndDate || "",
      team: store.profileState.team || "",
      expectedUpdatedAt: typeof store.profileState.updatedAt === "string" ? store.profileState.updatedAt : "",
    });
    if (updated && typeof updated.updatedAt === "string") {
      store.profileState.updatedAt = updated.updatedAt;
    }
    return true;
  } catch (err) {
    console.warn("Could not save profile settings:", err);
    return false;
  }
}

function showAboutStatus(text) {
  const statusEl = document.getElementById("settings-about-status");
  if (!statusEl) return;
  statusEl.textContent = text;
  clearTimeout(ui.aboutSaveTimer);
  ui.aboutSaveTimer = setTimeout(() => {
    statusEl.textContent = "";
  }, 1800);
}

async function flushPendingProfileSave() {
  if (profileSaveTimer) {
    clearTimeout(profileSaveTimer);
    profileSaveTimer = null;
  }
  if (!profileDirty) return;
  profileDirty = false;
  const ok = await saveProfile();
  showAboutStatus(ok ? "Saved ✓" : "Save failed");
}

function scheduleProfileSave() {
  profileDirty = true;
  if (profileSaveTimer) clearTimeout(profileSaveTimer);
  profileSaveTimer = setTimeout(() => {
    profileSaveTimer = null;
    flushPendingProfileSave();
  }, 450);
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
    const sprints = await getPiCalendar(store.jiraState);
    if (Array.isArray(sprints)) {
      store.piCalendar = sprints.filter(
        (s) =>
          s &&
          typeof s.pi === "string" &&
          s.pi &&
          typeof s.sprint === "number" &&
          typeof s.startDate === "string" &&
          typeof s.endDate === "string"
      );
      ensureCustomRangeDefaults();
      populateCustomSelects();
      renderJira();
      if (ui.activeView === "roadmap") {
        syncRoadmapControls();
        renderRoadmap();
      }
    }
  } catch (err) {
    console.warn("[pm-cockpit] Failed to load PI calendar from Jira adapter:", err);
  }
}

export function openIntentById(intentId) {
  if (!intentId) return;
  const intent = (store.state?.intents || []).find((i) => i.id === intentId);
  switchView("intent");
  ui.searchQuery = "";
  if (els.searchInput) els.searchInput.value = "";
  if (ui.horizonFilter !== "all") {
    ui.horizonFilter = "all";
    els.horizonBtns?.forEach((b) => b.classList.toggle("active", b.dataset.horizon === "all"));
  }
  if (ui.statusFilter !== "all" && intent && intent.status !== ui.statusFilter) {
    ui.statusFilter = "all";
    els.statusBtns?.forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
  }
  ui.selectedId = intentId;
  renderIntentList();
  renderInspector();
}

function wireModuleHooks() {
  registerNavigationHooks({
    renderThisWeek,
    renderIntentList,
    renderInspector,
    renderRoadmap,
    renderTodos,
    renderNotesList,
    renderNoteEditor,
    renderDiscovery,
    renderOpportunities,
    renderIdeas,
    renderObjectives,
    renderJira,
    renderPromptSettings,
    syncRoadmapControls,
    flushPendingIntentSave,
    flushPendingNoteSave,
    flushPendingProfileSave,
    unwrapNoteSearchHighlights,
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
    openDiscoveryById,
    openObjectiveById: (id) => {
      switchView("objectives");
      openObjectiveById(id);
    },
    openInTree: (type, id) => {
      switchView("objectives");
      focusInTree(type, id);
    },
    openProblemById: (id) => {
      switchView("opportunities");
      openProblemById(id);
    },
    openIdeaById: (id) => {
      switchView("ideas");
      openIdeaById(id);
    },
    openIntentById,
  });

  registerRoadmapIntentSaver(createIntentItem);
  registerTodosNoteOpener(openNoteById);
  registerThisWeekHooks({
    switchView,
    openNoteById,
    openTodoById: (todoId) => {
      switchView("todos");
      highlightTodoById(todoId);
    },
    openDiscoveryItemById: (backlogId) => {
      switchView("discovery");
      highlightBacklogItemById(backlogId);
    },
  });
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
    openProblemById: (problemId) => {
      switchView("opportunities");
      openProblemById(problemId);
    },
    openIdeaById: (ideaId) => {
      switchView("ideas");
      openIdeaById(ideaId);
    },
  });

  registerObjectivesHooks({
    openDiscoveryById,
    openProblemById: (id) => {
      switchView("opportunities");
      openProblemById(id);
    },
    openIdeaById: (id) => {
      switchView("ideas");
      openIdeaById(id);
    },
    openIntentById,
    onObjectivesChanged: () => {
      renderOpportunities();
      renderIdeas();
      renderInspector();
    },
  });

  registerOpportunitiesHooks({
    openObjectiveById: (id) => {
      switchView("objectives");
      openObjectiveById(id);
    },
    openInTree: (type, id) => {
      switchView("objectives");
      focusInTree(type, id);
    },
    openDiscoveryById,
    startIdeaFromProblem: (problem) => {
      switchView("ideas");
      startIdeaFromProblem(problem);
    },
    openIdeaById: (ideaId) => {
      switchView("ideas");
      openIdeaById(ideaId);
    },
    openIntentById,
  });

  registerIdeasHooks({
    openObjectiveById: (id) => {
      switchView("objectives");
      openObjectiveById(id);
    },
    openInTree: (type, id) => {
      switchView("objectives");
      focusInTree(type, id);
    },
    openDiscoveryById,
    openProblemById: (id) => {
      switchView("opportunities");
      openProblemById(id);
    },
    openIntentById,
    onIdeaPromoted: () => {
      renderIntentList();
      renderInspector();
      renderOpportunities();
    },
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

  els.searchInput.addEventListener("input", () => {
    ui.searchQuery = els.searchInput.value.trim().toLowerCase();
    if (ui.activeView === "this-week") {
      renderThisWeek();
    } else if (ui.activeView === "todos") {
      renderTodos();
    } else if (ui.activeView === "notes") {
      renderNotesList();
      highlightNoteEditorMatches(true);
    } else if (ui.activeView === "objectives") {
      renderObjectives();
    } else if (ui.activeView === "discovery") {
      renderDiscovery();
    } else if (ui.activeView === "opportunities") {
      renderOpportunities();
    } else if (ui.activeView === "ideas") {
      renderIdeas();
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
    if (ui.activeView === "this-week") {
      renderThisWeek();
    } else if (ui.activeView === "todos") {
      addTodo();
    } else if (ui.activeView === "notes") {
      addMeetingNote();
    } else if (ui.activeView === "objectives") {
      createObjectiveFromPrompt();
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

  // Raw JSON Modal
  document.getElementById("btn-close-json-modal").addEventListener("click", () => els.jsonModal.classList.add("hidden"));
  document.getElementById("btn-copy-raw-json").addEventListener("click", () => {
    navigator.clipboard?.writeText(els.rawJsonTextarea.value);
  });
  document.getElementById("btn-apply-raw-json").addEventListener("click", applyRawJson);

  // Theme & Settings
  document.querySelectorAll(".settings-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSettingsTab(btn.dataset.settingsTab));
  });
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setTheme(btn.dataset.themeChoice);
    });
  });
  document.getElementById("btn-retry-connection")?.addEventListener("click", () => {
    window.location.reload();
  });
  const aboutNameInput = document.getElementById("settings-about-name");
  aboutNameInput?.addEventListener("input", () => {
    store.profileState.name = aboutNameInput.value.trim();
    scheduleProfileSave();
  });
  aboutNameInput?.addEventListener("blur", () => {
    flushPendingProfileSave();
  });
  const aboutTeamInput = document.getElementById("settings-about-team");
  aboutTeamInput?.addEventListener("input", () => {
    store.profileState.team = aboutTeamInput.value.trim();
    scheduleProfileSave();
  });
  aboutTeamInput?.addEventListener("blur", () => {
    flushPendingProfileSave();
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
      closeProblemModal();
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

async function hydrateAllStores() {
  const [, intentState, todosState, notesState, discoveryState, problemsState, ideasState, objectivesState, jiraState, profileState, promptsState] =
    await Promise.all([
      loadViewPrefs(),
      loadState(),
      loadTodos(),
      loadNotes(),
      loadDiscovery(),
      loadProblems(),
      loadIdeas(),
      loadObjectives(),
      loadJira(),
      loadProfile(),
      loadPrompts(),
    ]);
  store.state = intentState;
  store.todosState = todosState;
  store.notesState = notesState;
  store.discoveryState = discoveryState;
  store.problemsState = problemsState;
  store.ideasState = ideasState;
  store.objectivesState = objectivesState;
  store.jiraState = jiraState;
  store.profileState = profileState;
  store.promptsState = promptsState;
  ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
  ui.selectedNoteId =
    store.notesState.notes.find((n) => n.date === getLocalDateStr(0))?.id ||
    store.notesState.notes[0]?.id ||
    null;
}

let lastSharedRefreshAt = 0;

async function refreshSharedTeamBrain() {
  lastSharedRefreshAt = Date.now();
  await Promise.all([hydrateDiscoveryFromServer(), hydrateProblemsFromServer()]);
}

function hasActiveInlineEdit() {
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
    return true;
  }
  return Boolean(document.querySelector(".modal:not(.hidden), .modal-backdrop:not(.hidden)"));
}

function updateSyncStatus(status) {
  const banner = document.getElementById("offline-readonly-banner");
  if (banner) {
    banner.classList.toggle("hidden", status !== "offline");
  }
}

function showCommandErrorToast(err) {
  let toast = document.getElementById("cockpit-command-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "cockpit-command-toast";
    toast.className = "cockpit-command-toast hidden";
    toast.setAttribute("role", "status");
    document.body?.appendChild(toast);
  }
  toast.textContent =
    err?.code === "CONFLICT"
      ? "Could not save — reload latest state"
      : err?.message || "Save failed";
  toast.classList.remove("hidden");
  clearTimeout(ui.commandToastTimer);
  ui.commandToastTimer = setTimeout(() => {
    toast?.classList.add("hidden");
  }, 4500);
}

async function init() {
  document.body?.classList.add("cockpit-loading");
  setBootState("BOOTING");
  updateSyncStatus("booting");
  commandClient.setHooks({
    onSyncStatusChange: updateSyncStatus,
    onCommandError: showCommandErrorToast,
  });
  wireModuleHooks();
  applySavedTheme();
  applyEnvironmentUi();
  renderDate();
  renderQuarterFilters();
  registerPrefsHooks({
    load: async () => {
      try {
        return await commandClient.getCollection("prefs");
      } catch (err) {
        console.warn("Could not load prefs:", err);
        return null;
      }
    },
    save: async (payload) => {
      try {
        return await commandClient.patchSingleton("prefs", payload);
      } catch (err) {
        console.warn("Could not save prefs:", err);
        return null;
      }
    },
  });
  await hydrateAllStores();
  if (isApiAvailable() && getBootState() !== "OFFLINE_READONLY") {
    setBootState("READY");
    updateSyncStatus("saved");
  } else {
    setBootState("OFFLINE_READONLY");
    updateSyncStatus("offline");
  }
  document.body?.classList.remove("cockpit-loading");
  bindGlobalEvents();
  bindThisWeekEvents();
  bindIntentListEvents();
  bindInspectorEvents();
  bindRoadmapEvents();
  bindTodoEvents();
  bindNotesEvents();
  bindDiscoveryEvents();
  bindOpportunitiesEvents();
  bindIdeasEvents();
  bindObjectivesEvents();
  bindJiraEvents();
  bindPromptSettingsEvents();

  document.getElementById("btn-refresh-shared")?.addEventListener("click", () => {
    refreshSharedTeamBrain();
  });
  window.addEventListener("focus", () => {
    if (ui.activeView !== "discovery" && ui.activeView !== "opportunities") return;
    if (hasActiveInlineEdit()) return;
    if (Date.now() - lastSharedRefreshAt < 12_000) return;
    refreshSharedTeamBrain();
  });

  syncIntentControls();
  syncRoadmapControls();
  render();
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
          ideas: store.ideasState,
          jira: store.jiraState,
          profile: store.profileState,
        }),
        switchView,
        reloadAll: async () => {
          await hydrateAllStores();
          render();
          renderTodos();
          renderNotesList();
          renderDiscovery();
          renderOpportunities();
          renderIdeas();
          renderJira();
        },
      });
    } catch (err) {
      console.warn("CockpitEnv.onInit failed:", err);
    }
  }
}

init();
