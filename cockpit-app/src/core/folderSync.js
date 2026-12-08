/**
 * @fileoverview File System Access API integration for syncing `intent.json`, `todos.json`,
 * `notes.json`, `jira.json`, and `assets/` media with a user-selected local directory.
 *
 * Guidelines & Agent Considerations:
 * - Uses `registerFolderSyncHooks()` (wired in `main.js`) to invoke plane normalizers,
 *   persisters, and re-renders without importing `planes/*` or `ui/*`.
 * - `applyFolderHandle()` reads existing JSON files if present, or seeds them via the
 *   registered `persist*` hooks if missing in the selected folder.
 * - Respects Chromium-only `window.showDirectoryPicker` availability and `FOLDER_EXPECTED_KEY`.
 */

import { ENV, isApiAvailable } from "./env.js";
import {
  store,
  ui,
  els,
  STORAGE_KEY,
  TODOS_STORAGE_KEY,
  NOTES_STORAGE_KEY,
  DISCOVERY_STORAGE_KEY,
  FOLDER_EXPECTED_KEY,
} from "./state.js";
import { saveFolderHandle, loadSavedFolderHandle, clearSavedFolderHandle } from "./idb.js";
import { hydrateEditorMedia, reconcileNotesMediaWithFolder } from "./media.js";

let folderHooks = {};

export function registerFolderSyncHooks(hooks) {
  folderHooks = hooks || {};
}

export function updateFolderBanner() {
  const banner = document.getElementById("folder-reconnect-banner");
  const textEl = document.getElementById("folder-reconnect-text");
  if (!banner) return;
  if (isApiAvailable() || ENV.mode !== "static") {
    banner.classList.add("hidden");
    return;
  }
  const expected = localStorage.getItem(FOLDER_EXPECTED_KEY);
  const shouldShow = Boolean(expected && !ui.dirHandle && !ui.folderBannerDismissed);
  banner.classList.toggle("hidden", !shouldShow);
  if (shouldShow && textEl) {
    textEl.textContent = `Data folder "${expected}" is disconnected. Reconnect before editing to avoid overwriting local changes.`;
  }
}

export function forgetSavedFolder() {
  localStorage.removeItem(FOLDER_EXPECTED_KEY);
  clearSavedFolderHandle();
  ui.dirHandle = null;
  ui.folderBannerDismissed = false;
  const btn = document.getElementById("btn-connect-folder");
  const statusText = document.getElementById("sidebar-folder-status");
  if (btn) btn.classList.remove("connected");
  if (statusText) statusText.textContent = "Local only · Connect folder";
  updateFolderBanner();
  folderHooks.renderSettings?.();
}

export async function tryAutoReconnectFolder() {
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

export async function reconnectOrPickFolder() {
  const saved = await loadSavedFolderHandle();
  if (saved && typeof saved.requestPermission === "function") {
    try {
      const perm = await saved.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") return;
      await applyFolderHandle(saved);
      return;
    } catch {
      await clearSavedFolderHandle();
    }
  }
  await connectLocalFolder();
}

export async function applyFolderHandle(handle) {
  ui.dirHandle = handle;
  ui.folderBannerDismissed = false;
  localStorage.setItem(FOLDER_EXPECTED_KEY, handle.name);
  const btn = document.getElementById("btn-connect-folder");
  const statusText = document.getElementById("sidebar-folder-status");
  if (btn) btn.classList.add("connected");
  if (statusText) statusText.textContent = `Synced: ${handle.name}`;
  updateFolderBanner();
  folderHooks.renderSettings?.();

  try {
    const fileHandle = await handle.getFileHandle("intent.json");
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (text.trim()) {
      store.state = folderHooks.normalizeImportedJson
        ? folderHooks.normalizeImportedJson(JSON.parse(text))
        : JSON.parse(text);
      ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store.state, null, 2));
      folderHooks.render?.();
    }
  } catch {
    await folderHooks.persistState?.();
  }

  try {
    const todoHandle = await handle.getFileHandle("todos.json");
    const todoFile = await todoHandle.getFile();
    const todoText = await todoFile.text();
    if (todoText.trim()) {
      const parsed = JSON.parse(todoText);
      if (parsed && Array.isArray(parsed.todos)) {
        store.todosState = { todos: parsed.todos };
        localStorage.setItem(TODOS_STORAGE_KEY, JSON.stringify(store.todosState, null, 2));
        folderHooks.render?.();
      }
    }
  } catch {
    await folderHooks.persistTodos?.();
  }

  try {
    const noteHandle = await handle.getFileHandle("notes.json");
    const noteFile = await noteHandle.getFile();
    const noteText = await noteFile.text();
    if (noteText.trim()) {
      const parsed = JSON.parse(noteText);
      if (parsed && Array.isArray(parsed.notes)) {
        store.notesState = { notes: parsed.notes };
        localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(store.notesState, null, 2));
        folderHooks.render?.();
      }
    }
  } catch {
    await folderHooks.persistNotes?.();
  }

  await reconcileNotesMediaWithFolder(handle);
  if (ui.activeView === "notes" && els.noteRichEditor) {
    hydrateEditorMedia(els.noteRichEditor);
  }

  try {
    const discHandle = await handle.getFileHandle("discovery.json");
    const discFile = await discHandle.getFile();
    const discText = await discFile.text();
    if (discText.trim()) {
      const parsed = JSON.parse(discText);
      if (parsed && (Array.isArray(parsed.entries) || Array.isArray(parsed.backlog))) {
        store.discoveryState = folderHooks.normalizeDiscoveryState
          ? folderHooks.normalizeDiscoveryState(parsed)
          : {
              weeklyTarget: Number(parsed.weeklyTarget) || 2,
              entries: Array.isArray(parsed.entries) ? parsed.entries : [],
              backlog: Array.isArray(parsed.backlog) ? parsed.backlog : [],
            };
        localStorage.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(store.discoveryState, null, 2));
        folderHooks.render?.();
      }
    }
  } catch {
    await folderHooks.persistDiscovery?.();
  }

  try {
    const jiraHandle = await handle.getFileHandle("jira.json");
    const jiraFile = await jiraHandle.getFile();
    const jiraText = await jiraFile.text();
    if (jiraText.trim() && folderHooks.normalizeJiraPayload) {
      store.jiraState.issues = folderHooks.normalizeJiraPayload(JSON.parse(jiraText));
      store.jiraState.lastSyncedAt = new Date().toISOString();
      store.jiraState.syncSource = "jira.json (Folder)";
      folderHooks.persistJira?.();
      folderHooks.renderJira?.();
    }
  } catch {
    // jira.json is optional
  }
}

export async function connectLocalFolder() {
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
