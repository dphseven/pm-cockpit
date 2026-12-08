/**
 * @fileoverview Note image media pipeline: client-side WebP compression, IndexedDB hot cache,
 * `assets/` folder sync/reconciliation, floating image resize overlay, and lightbox modal.
 *
 * Guidelines & Agent Considerations:
 * - Images are stored by `data-media-id` (`img_<ts>_<rand>.<ext>`) rather than inline base64
 *   so `notes.json` stays lightweight; `hydrateEditorMedia()` resolves object URLs on render.
 * - `mediaUrlCache` holds `URL.createObjectURL()` strings for the lifetime of the session.
 * - Keep `data-media-id` regex validation (`/^[a-zA-Z0-9._-]+$/`) intact to prevent path traversal
 *   when reading/writing inside the connected `assets/` directory.
 */

import { store, ui, IDB_MEDIA_STORE, MEDIA_ASSETS_DIR, mediaUrlCache } from "./state.js";
import { openHandleDb } from "./idb.js";

export function openMediaLightbox(src, alt) {
  const modal = document.getElementById("media-lightbox-modal");
  const img = document.getElementById("media-lightbox-img");
  if (!modal || !img || !src) return;
  img.src = src;
  img.alt = alt || "Expanded note image";
  modal.classList.remove("hidden");
}

export function closeMediaLightbox() {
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

export async function saveMediaToIdb(mediaId, blob) {
  const db = await openHandleDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_MEDIA_STORE, "readwrite");
    tx.objectStore(IDB_MEDIA_STORE).put(blob, mediaId);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadMediaFromIdb(mediaId) {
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

export async function writeMediaToAssetsDir(dirHandle, mediaId, blob) {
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

export async function readMediaFromAssetsDir(dirHandle, mediaId) {
  if (!dirHandle) return null;
  try {
    const assetsDir = await dirHandle.getDirectoryHandle(MEDIA_ASSETS_DIR, { create: false });
    const fileHandle = await assetsDir.getFileHandle(mediaId, { create: false });
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

export async function getMediaObjectUrl(mediaId) {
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

export async function saveAndSyncMedia(file) {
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

export function hydrateEditorMedia(container) {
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

export function attachNoteImageResizeOverlay(editor, onChange) {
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

export async function reconcileNotesMediaWithFolder(dirHandle) {
  if (!dirHandle || !Array.isArray(store.notesState?.notes)) return;
  const mediaIds = new Set();
  const tmp = document.createElement("div");
  for (const note of store.notesState.notes) {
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
    } catch {
      const blob = await loadMediaFromIdb(mediaId);
      if (blob) {
        await writeMediaToAssetsDir(dirHandle, mediaId, blob);
      }
    }
  }
}
