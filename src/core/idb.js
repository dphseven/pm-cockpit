/**
 * @fileoverview Low-level IndexedDB wrapper for persisting the File System Access
 * directory handle (`handles` store) and initializing the `media` object store.
 *
 * Guidelines & Agent Considerations:
 * - Bump the IndexedDB version in `openHandleDb()` if adding new object stores.
 * - Separated from `folderSync.js` and `media.js` so both can share `openHandleDb()`
 *   without circular dependencies.
 * - Failures are caught gracefully because IndexedDB may be unavailable in restricted contexts.
 */

import { IDB_NAME, IDB_STORE, IDB_MEDIA_STORE, IDB_FOLDER_KEY } from "./state.js";

export function openHandleDb() {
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

export async function saveFolderHandle(handle) {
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

export async function loadSavedFolderHandle() {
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

export async function clearSavedFolderHandle() {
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
