import "./helpers/dom-stub.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { openConfirmDeleteModal, closeConfirmDeleteModal } from "../../cockpit-app/src/core/confirmModal.js";

function makeEl(id = "") {
  const listeners = new Map();
  const classes = new Set(["hidden"]);
  return {
    id,
    textContent: "",
    focused: false,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener: (ev, fn) => {
      listeners.set(ev, fn);
    },
    focus() {
      this.focused = true;
    },
    async trigger(ev, eventObj = {}) {
      const fn = listeners.get(ev);
      if (fn) await fn(eventObj);
    },
  };
}

describe("core/confirmModal", () => {
  it("invokes onConfirm immediately when modal DOM is absent", () => {
    let called = false;
    openConfirmDeleteModal({ onConfirm: () => { called = true; } });
    assert.equal(called, true);
    openConfirmDeleteModal();
    closeConfirmDeleteModal();
  });

  it("opens, updates labels, handles cancel/backdrop, and runs onConfirm on OK click", async () => {
    const modal = makeEl("confirm-delete-modal");
    const closeBtn = makeEl("btn-confirm-delete-close");
    const cancelBtn = makeEl("btn-confirm-delete-cancel");
    const okBtn = makeEl("btn-confirm-delete-ok");
    const titleEl = makeEl("confirm-delete-title");
    const msgEl = makeEl("confirm-delete-msg");

    /** @type {Record<string, any>} */
    const map = {
      "confirm-delete-modal": modal,
      "btn-confirm-delete-close": closeBtn,
      "btn-confirm-delete-cancel": cancelBtn,
      "btn-confirm-delete-ok": okBtn,
      "confirm-delete-title": titleEl,
      "confirm-delete-msg": msgEl,
    };

    const origGetById = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) => map[id] || null;
    try {
      let confirmed = 0;
      openConfirmDeleteModal({
        title: "Delete Note",
        message: "Really delete?",
        confirmLabel: "Yes, Delete",
        onConfirm: async () => {
          confirmed += 1;
        },
      });
      assert.equal(modal.classList.contains("hidden"), false);
      assert.equal(titleEl.textContent, "Delete Note");
      assert.equal(msgEl.textContent, "Really delete?");
      assert.equal(okBtn.textContent, "Yes, Delete");
      assert.equal(cancelBtn.focused, true);

      // Backdrop click on child does not close; click on modal closes
      await modal.trigger("click", { target: titleEl });
      assert.equal(modal.classList.contains("hidden"), false);
      await modal.trigger("click", { target: modal });
      assert.equal(modal.classList.contains("hidden"), true);

      // Re-open with non-function onConfirm, then OK
      openConfirmDeleteModal({ onConfirm: /** @type {any} */ ("not-fn") });
      await okBtn.trigger("click");
      assert.equal(confirmed, 0);

      // Re-open with real onConfirm, then OK
      openConfirmDeleteModal({ onConfirm: async () => { confirmed += 1; } });
      await okBtn.trigger("click");
      assert.equal(confirmed, 1);
      assert.equal(modal.classList.contains("hidden"), true);
    } finally {
      globalThis.document.getElementById = origGetById;
    }
  });
});
