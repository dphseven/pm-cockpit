/**
 * @fileoverview Shared confirmation modal helper for destructive actions
 * (e.g., deleting a meeting note, to-do, or upcoming discovery session).
 *
 * Guidelines & Agent Considerations:
 * - Keep this module free of `integrations/`, `ui/`, and `planes/` imports.
 */

let pendingConfirmAction = null;
let listenersBound = false;

function bindConfirmModalListeners() {
  if (listenersBound) return;
  const modal = document.getElementById("confirm-delete-modal");
  if (!modal) return;
  listenersBound = true;

  document.getElementById("btn-confirm-delete-close")?.addEventListener("click", closeConfirmDeleteModal);
  document.getElementById("btn-confirm-delete-cancel")?.addEventListener("click", closeConfirmDeleteModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeConfirmDeleteModal();
  });
  document.getElementById("btn-confirm-delete-ok")?.addEventListener("click", async () => {
    const fn = pendingConfirmAction;
    closeConfirmDeleteModal();
    if (typeof fn === "function") {
      await fn();
    }
  });
}

export function closeConfirmDeleteModal() {
  pendingConfirmAction = null;
  document.getElementById("confirm-delete-modal")?.classList.add("hidden");
}

export function openConfirmDeleteModal({ title = "Confirm Delete", message = "Are you sure? This cannot be undone.", confirmLabel = "Delete", onConfirm } = {}) {
  bindConfirmModalListeners();
  const modal = document.getElementById("confirm-delete-modal");
  if (!modal) {
    if (typeof onConfirm === "function") onConfirm();
    return;
  }
  const titleEl = document.getElementById("confirm-delete-title");
  const msgEl = document.getElementById("confirm-delete-msg");
  const okBtn = document.getElementById("btn-confirm-delete-ok");
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (okBtn) okBtn.textContent = confirmLabel;
  pendingConfirmAction = typeof onConfirm === "function" ? onConfirm : null;
  modal.classList.remove("hidden");
  document.getElementById("btn-confirm-delete-cancel")?.focus();
}
