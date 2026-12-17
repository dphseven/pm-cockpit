/**
 * @fileoverview Ctrl/Cmd+K Command Palette registry, filtering, and execution.
 *
 * Guidelines & Agent Considerations:
 * - Plane-specific actions (`syncJiraNow`, `openJiraStatusModal`, `startNewIntent`,
 *   `addTodo`, `addMeetingNote`, etc.) are injected via `registerCommandActions()` in `main.js`.
 * - To add a new command, append an entry to `COMMANDS` with `{ label, shortcut, action }`;
 *   use `escapeHtml()` in `renderCmdList()` if labels ever include dynamic text.
 */

import { store, ui, els } from "../core/state.js";
import { downloadJson, escapeHtml, getRollingQuarters } from "../core/utils.js";
import { switchView, toggleTheme } from "./navigation.js";

let cmdActions = {};

export function registerCommandActions(actions) {
  cmdActions = actions || {};
}

const COMMANDS = [
  { label: "Go to Intent", shortcut: "View", action: () => switchView("intent") },
  { label: "Go to Roadmap", shortcut: "View", action: () => switchView("roadmap") },
  { label: "Go to To-Dos", shortcut: "View", action: () => switchView("todos") },
  { label: "Go to Notes", shortcut: "View", action: () => switchView("notes") },
  { label: "Go to Discovery", shortcut: "View", action: () => switchView("discovery") },
  { label: "Go to Problems & Opportunities", shortcut: "View", action: () => switchView("opportunities") },
  { label: "Go to Ideas", shortcut: "View", action: () => switchView("ideas") },
  { label: "Go to Solutioning", shortcut: "View", action: () => switchView("solutioning") },
  { label: "Go to Jira", shortcut: "View", action: () => switchView("jira") },
  { label: "Go to Settings", shortcut: "View", action: () => switchView("settings") },
  {
    label: "Sync Jira",
    shortcut: "Jira",
    action: () => {
      if (ui.activeView !== "jira") switchView("jira");
      cmdActions.syncJiraNow?.();
    },
  },
  {
    label: "Update Epic Status",
    shortcut: "Jira",
    action: () => {
      if (ui.activeView !== "jira") switchView("jira");
      cmdActions.openJiraStatusModal?.("Epic");
    },
  },
  {
    label: "Update Story Status",
    shortcut: "Jira",
    action: () => {
      if (ui.activeView !== "jira") switchView("jira");
      cmdActions.openJiraStatusModal?.("Story");
    },
  },
  {
    label: "New Intent",
    shortcut: "Create",
    action: () => {
      if (ui.activeView !== "intent") switchView("intent");
      cmdActions.startNewIntent?.();
    },
  },
  {
    label: "New To-Do",
    shortcut: "Create",
    action: () => {
      if (ui.activeView !== "todos") switchView("todos");
      cmdActions.addTodo?.();
    },
  },
  {
    label: "New Meeting",
    shortcut: "Create",
    action: () => {
      if (ui.activeView !== "notes") switchView("notes");
      cmdActions.addMeetingNote?.();
    },
  },
  {
    label: "New Discovery",
    shortcut: "Create",
    action: () => {
      if (ui.activeView !== "discovery") switchView("discovery");
      cmdActions.openDiscoveryModal?.();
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
  { label: "Export todos.json", shortcut: "JSON", action: () => downloadJson("todos.json", store.todosState) },
  { label: "Export notes.json", shortcut: "JSON", action: () => downloadJson("notes.json", store.notesState) },
  { label: "Export discovery.json", shortcut: "JSON", action: () => downloadJson("discovery.json", store.discoveryState) },
  { label: "Export intent.json", shortcut: "JSON", action: () => cmdActions.exportJsonFile?.() },
  { label: "View / Edit Raw intent.json", shortcut: "JSON", action: () => cmdActions.openRawJsonModal?.() },
  { label: "Toggle Dark / Light Theme", shortcut: "UI", action: () => toggleTheme() },
];

export function clickHorizon(h) {
  if (ui.activeView !== "intent") switchView("intent");
  const btn = document.querySelector(`#horizon-filters .seg-btn[data-horizon="${h}"]`);
  if (btn) btn.click();
}

export function openCmdPalette() {
  els.cmdModal.classList.remove("hidden");
  els.cmdInput.value = "";
  renderCmdList();
  els.cmdInput.focus();
}

export function renderCmdList() {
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
