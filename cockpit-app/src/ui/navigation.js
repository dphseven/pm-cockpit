/**
 * @fileoverview Primary view switching (`switchView`), global `render()` dispatcher,
 * dark/light theme management, and Settings panel rendering.
 *
 * Guidelines & Agent Considerations:
 * - Uses `registerNavigationHooks()` (wired in `main.js`) to flush pending autosaves and
 *   invoke plane renderers without creating circular imports with `planes/*`.
 * - `switchView()` updates `#view-title`, primary CTA (`#btn-new-intent`), search box
 *   placeholder/visibility, and persists `VIEW_KEY` to `localStorage`.
 * - When adding a new top-level view, add its label/branch in `switchView()` and register
 *   its renderer in `main.js`.
 */

import {
  store,
  ui,
  els,
  THEME_KEY,
  VIEW_KEY,
} from "../core/state.js";

let navHooks = {};

export function registerNavigationHooks(hooks) {
  navHooks = hooks || {};
}

export const DEFAULT_VIEW = "todos";
const VALID_VIEWS = ["intent", "roadmap", "todos", "notes", "discovery", "opportunities", "ideas", "solutioning", "jira", "settings"];
const VALID_SETTINGS_TABS = ["appearance", "about", "data", "jira", "dev"];
const VALID_THEMES = ["dark", "light", "navy-emerald", "midnight-teal"];
let activeSettingsTab = "appearance";

export function parseHashRoute(hash = window.location.hash) {
  const cleaned = String(hash || "").replace(/^#\/?/, "").trim();
  if (!cleaned) return null;
  const [rawView, rawSub] = cleaned.split("/");
  if (!VALID_VIEWS.includes(rawView)) return null;
  const settingsTab = rawView === "settings" && VALID_SETTINGS_TABS.includes(rawSub) ? rawSub : null;
  return { view: rawView, settingsTab };
}

function formatHashRoute(viewName, settingsTab = null) {
  if (viewName === "settings" && settingsTab && VALID_SETTINGS_TABS.includes(settingsTab)) {
    return `#/settings/${settingsTab}`;
  }
  return `#/${viewName}`;
}

function setRouteHash(targetHash, { replace = false } = {}) {
  if (window.location.hash === targetHash) return;
  if (replace) {
    try {
      history.replaceState(null, "", targetHash);
      return;
    } catch {
      // Fallback for environments where replaceState is restricted
    }
  }
  window.location.hash = targetHash;
}

export function syncViewFromHash() {
  const parsed = parseHashRoute(window.location.hash);
  if (!parsed) {
    switchView(DEFAULT_VIEW, { replace: true });
    return;
  }
  const sameView = ui.activeView === parsed.view;
  const sameTab = parsed.view !== "settings" || !parsed.settingsTab || activeSettingsTab === parsed.settingsTab;
  if (sameView && sameTab) return;
  switchView(parsed.view, { updateHash: false, settingsTab: parsed.settingsTab });
}

export function switchView(viewName, options = {}) {
  const targetView = VALID_VIEWS.includes(viewName) ? viewName : DEFAULT_VIEW;
  const { updateHash = true, replace = false, settingsTab = null } = options;
  const prevView = ui.activeView;
  navHooks.flushPendingIntentSave?.();
  navHooks.flushPendingNoteSave?.();
  navHooks.flushPendingProfileSave?.();
  ui.activeView = targetView;
  if (targetView !== prevView && (ui.searchQuery || els.searchInput?.value)) {
    ui.searchQuery = "";
    if (els.searchInput) els.searchInput.value = "";
  }
  localStorage.setItem(VIEW_KEY, targetView);
  els.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === targetView));
  els.viewSections.forEach((s) => s.classList.toggle("active", s.id === `view-${targetView}`));
  const labels = {
    intent: "Intent",
    roadmap: "Roadmap",
    todos: "To-Dos",
    notes: "Notes",
    discovery: "Discovery",
    opportunities: "Problems & Opportunities",
    ideas: "Ideas",
    solutioning: "Solutioning",
    jira: "Jira",
    settings: "Settings",
  };
  els.viewTitle.textContent = labels[targetView] || "Cockpit";
  const searchBox = els.searchInput?.closest(".search-box");
  if (targetView !== "notes") {
    navHooks.unwrapNoteSearchHighlights?.();
  }
  const refreshBtn = document.getElementById("btn-refresh-shared");
  if (refreshBtn) {
    refreshBtn.classList.toggle("hidden", targetView !== "discovery" && targetView !== "opportunities");
  }

  if (targetView === "todos") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ New To-Do";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter to-dos, requestor, priority...";
    navHooks.renderTodos?.();
  } else if (targetView === "notes") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ New Meeting";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.remove("hidden");
    els.searchInput.placeholder = "Filter notes & meetings...";
    navHooks.renderNotesList?.();
    navHooks.renderNoteEditor?.();
  } else if (targetView === "jira") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "Sync Jira";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter Jira key, summary, assignee...";
    navHooks.renderJira?.();
  } else if (targetView === "roadmap") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter roadmap by intent, team, lead...";
    navHooks.syncRoadmapControls?.();
    navHooks.renderRoadmap?.();
  } else if (targetView === "discovery") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ Log Discovery";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter discovery by title, takeaways, tags, problem...";
    navHooks.renderDiscovery?.();
  } else if (targetView === "opportunities") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter problems & opportunities by title, summary, tags...";
    navHooks.renderOpportunities?.();
  } else if (targetView === "ideas") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter ideas by title, rationale, tags...";
    navHooks.renderIdeas?.();
  } else if (targetView === "solutioning") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter discovery, opportunities, ideas, intents...";
    navHooks.renderSolutioning?.();
  } else if (targetView === "settings") {
    searchBox?.classList.add("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    if (settingsTab && VALID_SETTINGS_TABS.includes(settingsTab)) {
      switchSettingsTab(settingsTab, { updateHash: false });
    }
    renderSettings();
  } else if (targetView === "intent") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ New Intent";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter intents, docs, next actions...";
    navHooks.renderIntentList?.();
    navHooks.renderInspector?.();
  }

  if (updateHash) {
    const resolvedTab = targetView === "settings" ? (settingsTab || activeSettingsTab) : null;
    setRouteHash(formatHashRoute(targetView, resolvedTab), { replace });
  }
}

export function render() {
  els.focusInput.value = store.state.operatingFocus || "";
  navHooks.renderIntentList?.();
  navHooks.renderInspector?.();
  if (ui.activeView === "roadmap") navHooks.renderRoadmap?.();
  navHooks.renderTodos?.();
  navHooks.renderNotesList?.();
  navHooks.renderNoteEditor?.();
  navHooks.renderDiscovery?.();
  navHooks.renderOpportunities?.();
  navHooks.renderIdeas?.();
  if (ui.activeView === "solutioning") navHooks.renderSolutioning?.();
  navHooks.renderJira?.();
}

export function applySavedTheme() {
  const raw = localStorage.getItem(THEME_KEY);
  const saved = VALID_THEMES.includes(raw) ? raw : "dark";
  document.documentElement.setAttribute("data-theme", saved);
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeChoice === saved);
  });
}

export function setTheme(themeName) {
  const next = VALID_THEMES.includes(themeName) ? themeName : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
  renderSettings();
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "light" ? "dark" : "light";
  setTheme(next);
}

export function switchSettingsTab(tabName, options = {}) {
  const target = VALID_SETTINGS_TABS.includes(tabName) ? tabName : "appearance";
  activeSettingsTab = target;
  document.querySelectorAll(".settings-tab").forEach((btn) => {
    const isActive = btn.dataset.settingsTab === target;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  });
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `settings-panel-${target}`);
  });
  if (options.updateHash !== false && ui.activeView === "settings") {
    setRouteHash(formatHashRoute("settings", target));
  }
}

export function renderSettings() {
  const currentTheme = document.documentElement.getAttribute("data-theme") || "dark";
  document.querySelectorAll(".settings-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSettingsTab(btn.dataset.settingsTab));
  });
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeChoice === currentTheme);
  });
  document.querySelectorAll("[data-pref-key]").forEach((btn) => {
    const key = btn.dataset.prefKey;
    const val = btn.dataset.prefVal === "true";
    btn.classList.toggle("active", Boolean(ui[key]) === val);
  });
  const cfg = store.jiraState.config || {};
  if (els.jiraBaseUrl) els.jiraBaseUrl.value = cfg.baseUrl || "";
  if (els.jiraDefaultProject) els.jiraDefaultProject.value = cfg.defaultProject || "";
  if (els.jiraJql) els.jiraJql.value = cfg.jql || "assignee = currentUser() ORDER BY updated DESC";
  if (els.jiraToken) els.jiraToken.value = cfg.token || "";
  const aboutNameInput = document.getElementById("settings-about-name");
  if (aboutNameInput && document.activeElement !== aboutNameInput) {
    aboutNameInput.value = store.profileState.name || "";
  }
  const aboutTeamInput = document.getElementById("settings-about-team");
  if (aboutTeamInput && document.activeElement !== aboutTeamInput) {
    aboutTeamInput.value = store.profileState.team || "";
  }
}
