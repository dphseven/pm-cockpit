/**
 * @fileoverview Centralized reactive-by-convention state container (`store`, `ui`),
 * storage key constants, DOM element cache (`els`), and view preference persistence.
 *
 * Guidelines & Agent Considerations:
 * - `store` holds domain payloads (`state`, `todosState`, `notesState`, `jiraState`,
 *   `profileState`, `piCalendar`) as mutable properties so planes can read/replace them
 *   without circular imports.
 * - `els` is queried once at module evaluation time (after DOM parse via `<script defer>`).
 *   For dynamically rendered elements, query them inside the relevant render function.
 * - Keep this module free of plane/UI imports; use `writeFolderJson` for shared folder writes.
 */

import { getLocalDateStr } from "./utils.js";

export const STORAGE_KEY = "pm_cockpit_intent_v1";
export const TODOS_STORAGE_KEY = "pm_cockpit_todos_v1";
export const NOTES_STORAGE_KEY = "pm_cockpit_notes_v1";
export const DISCOVERY_STORAGE_KEY = "pm_cockpit_discovery_v1";
export const PROBLEMS_STORAGE_KEY = "pm_cockpit_problems_v1";
export const IDEAS_STORAGE_KEY = "pm_cockpit_ideas_v1";
export const OBJECTIVES_STORAGE_KEY = "pm_cockpit_objectives_v1";
export const JIRA_STORAGE_KEY = "pm_cockpit_jira_v1";
export const PROFILE_STORAGE_KEY = "pm_cockpit_profile_v1";
export const THEME_KEY = "pm_cockpit_theme";
export const VIEW_KEY = "pm_cockpit_active_view";
export const PREFS_STORAGE_KEY = "pm_cockpit_prefs_v1";
export const IDB_NAME = "pm_cockpit_db";
export const IDB_STORE = "handles";
export const IDB_MEDIA_STORE = "media";
export const IDB_FOLDER_KEY = "data_dir";
export const MEDIA_ASSETS_DIR = "assets";

export const mediaUrlCache = new Map();

/** @type {"BOOTING" | "READY" | "OFFLINE_READONLY"} */
let bootState = "BOOTING";

/** @returns {"BOOTING" | "READY" | "OFFLINE_READONLY"} */
export function getBootState() {
  return bootState;
}

/** @param {"BOOTING" | "READY" | "OFFLINE_READONLY"} next */
export function setBootState(next) {
  if (next !== "BOOTING" && next !== "READY" && next !== "OFFLINE_READONLY") {
    throw new Error(`Invalid bootState: ${next}`);
  }
  bootState = next;
  return bootState;
}

export const store = {
  state: { intents: [] },
  todosState: { todos: [] },
  notesState: { notes: [] },
  discoveryState: { entries: [], backlog: [] },
  problemsState: { problems: [] },
  ideasState: { ideas: [] },
  objectivesState: { objectives: [] },
  jiraState: { config: {}, issues: [], lastSyncedAt: "", syncSource: "" },
  profileState: { name: "", sprintEndDate: "" },
  promptsState: { updatedAt: "", templates: {} },
  piCalendar: [],
};

const DEFAULT_VIEW_PREFS = {
  intentCompact: false,
  intentGroupByProduct: false,
  intentGroupByStage: false,
  roadmapCompressed: false,
  roadmapShowDone: true,
  roadmapGroupByProduct: false,
  todoSortMode: "importance",
  discovery: { weeklyTarget: 2, quarterlyTarget: 25 },
};

export function applyViewPrefs(parsed) {
  if (!parsed || typeof parsed !== "object") return;
  if (typeof parsed.intentCompact === "boolean") ui.intentCompact = parsed.intentCompact;
  if (typeof parsed.intentGroupByProduct === "boolean") ui.intentGroupByProduct = parsed.intentGroupByProduct;
  if (typeof parsed.intentGroupByStage === "boolean") ui.intentGroupByStage = parsed.intentGroupByStage;
  if (typeof parsed.roadmapCompressed === "boolean") ui.roadmapCompressed = parsed.roadmapCompressed;
  if (typeof parsed.roadmapShowDone === "boolean") ui.roadmapShowDone = parsed.roadmapShowDone;
  if (typeof parsed.roadmapGroupByProduct === "boolean") ui.roadmapGroupByProduct = parsed.roadmapGroupByProduct;
  if (parsed.todoSortMode === "urgency" || parsed.todoSortMode === "importance") {
    ui.todoSortMode = parsed.todoSortMode;
  }
  if (parsed.discovery && typeof parsed.discovery === "object") {
    const weekly = Number(parsed.discovery.weeklyTarget);
    const quarterly = Number(parsed.discovery.quarterlyTarget);
    if (Number.isFinite(weekly) && weekly > 0) ui.discoveryWeeklyTarget = weekly;
    if (Number.isFinite(quarterly) && quarterly > 0) ui.discoveryQuarterlyTarget = quarterly;
  }
}

let prefsHooks = {
  /** @type {(() => Promise<any>) | null} */
  load: null,
  /** @type {((payload: Record<string, any>) => Promise<any>) | null} */
  save: null,
};

let prefsUpdatedAt = "";

export function registerPrefsHooks(hooks) {
  prefsHooks = {
    load: hooks?.load || null,
    save: hooks?.save || null,
  };
}

export async function loadViewPrefs() {
  const parsed = prefsHooks.load ? await prefsHooks.load() : null;
  if (parsed && typeof parsed === "object") {
    if (typeof parsed.updatedAt === "string") prefsUpdatedAt = parsed.updatedAt;
    applyViewPrefs(parsed);
    return {
      intentCompact: ui.intentCompact,
      intentGroupByProduct: ui.intentGroupByProduct,
      intentGroupByStage: ui.intentGroupByStage,
      roadmapCompressed: ui.roadmapCompressed,
      roadmapShowDone: ui.roadmapShowDone,
      roadmapGroupByProduct: ui.roadmapGroupByProduct,
      todoSortMode: ui.todoSortMode,
      discovery: {
        weeklyTarget: ui.discoveryWeeklyTarget,
        quarterlyTarget: ui.discoveryQuarterlyTarget,
      },
    };
  }
  return { ...DEFAULT_VIEW_PREFS, discovery: { ...DEFAULT_VIEW_PREFS.discovery } };
}

export const ui = {
  activeView: "intent",
  horizonFilter: "all",
  statusFilter: "all",
  todoStatusFilter: "pending",
  todoSortMode: DEFAULT_VIEW_PREFS.todoSortMode,
  intentCompact: DEFAULT_VIEW_PREFS.intentCompact,
  intentGroupByProduct: DEFAULT_VIEW_PREFS.intentGroupByProduct,
  intentGroupByStage: DEFAULT_VIEW_PREFS.intentGroupByStage,
  collapsedProducts: new Set(),
  collapsedStages: new Set(),
  pendingDoneIds: new Set(),
  pendingDoneTimers: {},
  todoSortTimer: null,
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
  roadmapCompressed: DEFAULT_VIEW_PREFS.roadmapCompressed,
  roadmapShowDone: DEFAULT_VIEW_PREFS.roadmapShowDone,
  roadmapShowAllEpics: false,
  roadmapGroupByProduct: DEFAULT_VIEW_PREFS.roadmapGroupByProduct,
  roadmapExpandedIntents: new Set(),
  searchQuery: "",
  selectedId: null,
  selectedNoteId: null,
  notesStartOffset: -14,
  notesEndOffset: 0,
  notesSaveTimer: null,
  notesFeedbackTimer: null,
  dragNoteId: null,
  discoveryPersonaFilter: "all",
  discoveryTypeFilter: "all",
  discoveryProblemFilter: "",
  discoveryBacklogStatusFilter: "active",
  discoveryBacklogPmFilter: "all",
  discoveryWeeklyTarget: DEFAULT_VIEW_PREFS.discovery.weeklyTarget,
  discoveryQuarterlyTarget: DEFAULT_VIEW_PREFS.discovery.quarterlyTarget,
  selectedDiscoveryId: null,
  problemsTypeFilter: "all",
  problemsStatusFilter: "all",
  problemsShowAddressed: false,
  selectedProblemId: null,
  ideasStatusFilter: "all",
  ideasShowPromoted: false,
  selectedIdeaId: null,
  selectedObjectiveId: null,
  objectivesSearch: "",
  collapsedObjectiveIds: [],
  draftDocs: [],
  saveTimer: null,
  saveFeedbackTimer: null,
};

export async function saveViewPrefs() {
  if (!prefsHooks.save) return null;
  const updated = await prefsHooks.save({
    intentCompact: ui.intentCompact,
    intentGroupByProduct: ui.intentGroupByProduct,
    intentGroupByStage: ui.intentGroupByStage,
    roadmapCompressed: ui.roadmapCompressed,
    roadmapShowDone: ui.roadmapShowDone,
    roadmapGroupByProduct: ui.roadmapGroupByProduct,
    todoSortMode: ui.todoSortMode,
    discovery: {
      weeklyTarget: ui.discoveryWeeklyTarget,
      quarterlyTarget: ui.discoveryQuarterlyTarget,
    },
    expectedUpdatedAt: prefsUpdatedAt,
  });
  if (updated && typeof updated.updatedAt === "string") {
    prefsUpdatedAt = updated.updatedAt;
  }
  return updated;
}

export const els = {
  todayDate: document.getElementById("today-date"),
  navItems: document.querySelectorAll(".nav-item"),
  viewSections: document.querySelectorAll(".view-section"),
  viewTitle: document.getElementById("view-title"),
  btnNewPrimary: document.getElementById("btn-new-intent"),
  btnImportMeetingsOpen: document.getElementById("btn-import-meetings-open"),
  importMeetingsModal: document.getElementById("import-meetings-modal"),
  searchInput: document.getElementById("intent-search"),
  horizonBtns: document.querySelectorAll("#horizon-filters .seg-btn"),
  statusBtns: document.querySelectorAll("#status-filters .pill"),
  intentList: document.getElementById("intent-list"),
  todoStatusBtns: document.querySelectorAll("#todo-status-filters .seg-btn"),
  todoSortBtns: document.querySelectorAll("#todo-sort-mode .seg-btn"),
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
  jiraDefaultProject: document.getElementById("jira-default-project"),
  jiraJql: document.getElementById("jira-jql"),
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
  fieldSdlcStage: document.getElementById("field-sdlc-stage"),
  fieldStatus: document.getElementById("field-status"),
  fieldProduct: document.getElementById("field-product"),
  fieldTeam: document.getElementById("field-team"),
  fieldEngLead: document.getElementById("field-eng-lead"),
  fieldWhy: document.getElementById("field-why"),
  fieldScope: document.getElementById("field-scope"),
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
