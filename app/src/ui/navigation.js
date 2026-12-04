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
  FOLDER_EXPECTED_KEY,
} from "../core/state.js";

let navHooks = {};

export function registerNavigationHooks(hooks) {
  navHooks = hooks || {};
}

export function switchView(viewName) {
  navHooks.flushPendingIntentSave?.();
  navHooks.flushPendingNoteSave?.();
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
    navHooks.unwrapNoteSearchHighlights?.();
  }

  if (viewName === "todos") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ New To-Do";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter to-dos, requestor, priority...";
    navHooks.renderTodos?.();
  } else if (viewName === "notes") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "+ New Meeting";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.remove("hidden");
    els.searchInput.placeholder = "Filter notes & meetings...";
    navHooks.renderNotesList?.();
    navHooks.renderNoteEditor?.();
  } else if (viewName === "jira") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.textContent = "Sync Jira";
    els.btnNewPrimary.classList.remove("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter Jira key, summary, assignee...";
    navHooks.renderJira?.();
  } else if (viewName === "roadmap") {
    searchBox?.classList.remove("hidden");
    els.btnNewPrimary.classList.add("hidden");
    els.btnImportMeetingsOpen?.classList.add("hidden");
    els.searchInput.placeholder = "Filter roadmap by intent, team, lead...";
    navHooks.syncRoadmapControls?.();
    navHooks.renderRoadmap?.();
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
    navHooks.renderIntentList?.();
    navHooks.renderInspector?.();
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
  navHooks.renderJira?.();
}

export function applySavedTheme() {
  const saved = localStorage.getItem(THEME_KEY) || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeChoice === saved);
  });
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
  renderSettings();
}

export function switchSettingsTab(tabName) {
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
  const cfg = store.jiraState.config || {};
  if (els.jiraBaseUrl) els.jiraBaseUrl.value = cfg.baseUrl || "";
  if (els.jiraApiVersion) els.jiraApiVersion.value = cfg.apiMode || "v2-token";
  if (els.jiraDefaultProject) els.jiraDefaultProject.value = cfg.defaultProject || "";
  if (els.jiraJql) els.jiraJql.value = cfg.jql || "assignee = currentUser() ORDER BY updated DESC";
  if (els.jiraEmail) els.jiraEmail.value = cfg.email || "";
  if (els.jiraToken) els.jiraToken.value = cfg.token || "";
  const aboutTeamInput = document.getElementById("settings-about-team");
  if (aboutTeamInput && document.activeElement !== aboutTeamInput) {
    aboutTeamInput.value = store.profileState.team || "";
  }
}
