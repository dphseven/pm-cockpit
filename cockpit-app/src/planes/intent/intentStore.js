/**
 * @fileoverview Intent domain store (`intent.json`): commandClient v2.0 persistence,
 * search/horizon/status filtering, JSON export, import normalization, and Raw JSON modal.
 *
 * Guidelines & Agent Considerations:
 * - `normalizeImportedJson()` accepts both `{ operatingFocus, intents }` and a legacy
 *   plain array `[...]` of intents—preserve this compatibility when changing schema.
 * - All mutations go through `commandClient` with `expectedUpdatedAt` + rollback on `PATCH`
 *   failure and server-confirmed `POST`/`DELETE`.
 */

import { commandClient } from "../../core/commandClient.js";
import { store, ui, els } from "../../core/state.js";
import { downloadJson } from "../../core/utils.js";
import { compareSpanValues, doesIntentMatchQuarter } from "../../core/span.js";
import { stripHtml } from "../../core/richText.js";
import { render } from "../../ui/navigation.js";

function normalizeIntentItem(item) {
  const safe = item && typeof item === "object" ? item : {};
  return {
    ...safe,
    id: String(safe.id || `int-${Date.now().toString(36)}`),
    title: String(safe.title || "Untitled Intent"),
    sourceIdeaId: typeof safe.sourceIdeaId === "string" ? safe.sourceIdeaId : "",
    problemIds: Array.isArray(safe.problemIds)
      ? safe.problemIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [],
    createdAt: typeof safe.createdAt === "string" ? safe.createdAt : "",
    updatedAt: typeof safe.updatedAt === "string" ? safe.updatedAt : "",
  };
}

export async function loadState() {
  try {
    const parsed = await commandClient.getCollection("intent");
    if (parsed && Array.isArray(parsed.intents)) {
      return {
        operatingFocus: typeof parsed.operatingFocus === "string" ? parsed.operatingFocus : "",
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
        intents: parsed.intents.map(normalizeIntentItem),
      };
    }
  } catch (err) {
    console.warn("Could not load intent collection, starting empty.", err);
  }
  return { operatingFocus: "", updatedAt: "", intents: [] };
}

export async function createIntentItem(payload) {
  try {
    const created = await commandClient.createItem("intent.items", payload);
    const normalized = normalizeIntentItem(created);
    store.state.intents.unshift(normalized);
    return normalized;
  } catch (err) {
    console.warn("Could not create intent:", err);
    return null;
  }
}

export async function patchIntentItem(item, patchFields, onRollback) {
  const snapshot = { ...item };
  const expectedUpdatedAt = typeof item.updatedAt === "string" ? item.updatedAt : "";
  Object.assign(item, patchFields);
  try {
    const updated = await commandClient.patchItem("intent.items", item.id, {
      ...patchFields,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      item.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    Object.assign(item, snapshot);
    onRollback?.();
    render();
    return false;
  }
}

export async function deleteIntentItem(id) {
  try {
    await commandClient.deleteItem("intent.items", id);
    store.state.intents = store.state.intents.filter((i) => i.id !== id);
    return true;
  } catch (err) {
    console.warn("Could not delete intent:", err);
    return false;
  }
}

export async function patchOperatingFocus(operatingFocus) {
  const prev = store.state.operatingFocus;
  const expectedUpdatedAt = typeof store.state.updatedAt === "string" ? store.state.updatedAt : "";
  store.state.operatingFocus = operatingFocus;
  try {
    const updated = await commandClient.patchSingleton("intent", {
      operatingFocus,
      expectedUpdatedAt,
    });
    if (updated && typeof updated.updatedAt === "string") {
      store.state.updatedAt = updated.updatedAt;
    }
    return true;
  } catch {
    store.state.operatingFocus = prev;
    if (els.focusInput) els.focusInput.value = prev;
    return false;
  }
}

export function getFilteredIntents() {
  return store.state.intents
    .filter((item) => {
      if (ui.horizonFilter !== "all") {
        if (!doesIntentMatchQuarter(item, ui.horizonFilter)) return false;
      }
      if (ui.statusFilter !== "all" && item.status !== ui.statusFilter) return false;
      if (ui.searchQuery) {
        const hay = [
          item.title,
          item.product,
          item.team,
          item.engLead,
          item.why,
          stripHtml(item.scope || ""),
          item.waitingOn,
          item.start,
          item.end,
          ...(item.docs || []).map((d) => `${d.name} ${d.url}`),
          ...(item.epics || []).map((e) => (typeof e === "string" ? e : `${e.key} ${e.summary} ${e.start || ""} ${e.end || ""}`)),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => compareSpanValues(a.start || a.horizon, b.start || b.horizon));
}

export function exportJsonFile() {
  downloadJson("intent.json", store.state);
}

export function normalizeImportedJson(parsed) {
  if (Array.isArray(parsed)) {
    return {
      operatingFocus: store.state.operatingFocus || "",
      updatedAt: store.state.updatedAt || "",
      intents: parsed.map((item, idx) => ({
        id: item.id || `int-imp-${Date.now()}-${idx}`,
        title: item.title || "Untitled Intent",
        start: item.start || item.targetDate || (item.horizon ? item.horizon.toUpperCase() : ""),
        end: item.end || item.targetDate || (item.horizon ? item.horizon.toUpperCase() : ""),
        sdlcStage: item.sdlcStage || "ideation",
        status: item.status || "not-started",
        product: item.product || "",
        team: item.team || "",
        engLead: item.engLead || "",
        why: item.why || "",
        scope: item.scope || "",
        waitingOn: item.waitingOn || "",
        docs: Array.isArray(item.docs)
          ? item.docs.map((d, dIdx) => ({
              id: d.id || `doc-${Date.now()}-${dIdx}`,
              name: d.name || "",
              url: d.url || "",
            }))
          : [],
        sourceIdeaId: typeof item.sourceIdeaId === "string" ? item.sourceIdeaId : "",
        problemIds: Array.isArray(item.problemIds)
          ? item.problemIds.map((id) => String(id || "").trim()).filter(Boolean)
          : [],
        updatedAt: item.updatedAt || "",
      })),
    };
  }
  if (parsed && Array.isArray(parsed.intents)) {
    return {
      operatingFocus: parsed.operatingFocus || "",
      updatedAt: parsed.updatedAt || store.state.updatedAt || "",
      intents: parsed.intents.map(normalizeIntentItem),
    };
  }
  throw new Error("Expected an array or an object with an 'intents' array.");
}

export function openRawJsonModal() {
  els.rawJsonError.textContent = "";
  els.rawJsonTextarea.value = JSON.stringify(store.state, null, 2);
  els.jsonModal.classList.remove("hidden");
}

export async function applyRawJson() {
  try {
    const parsed = normalizeImportedJson(JSON.parse(els.rawJsonTextarea.value));
    if (parsed.operatingFocus !== store.state.operatingFocus) {
      await patchOperatingFocus(parsed.operatingFocus);
    }
    const existingById = new Map(store.state.intents.map((i) => [i.id, i]));
    const nextIds = new Set(parsed.intents.map((i) => i.id));
    for (const oldItem of [...store.state.intents]) {
      if (!nextIds.has(oldItem.id)) {
        await deleteIntentItem(oldItem.id);
      }
    }
    for (const nextItem of parsed.intents) {
      const existing = existingById.get(nextItem.id);
      if (!existing) {
        await createIntentItem(nextItem);
      } else {
        const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = nextItem;
        await patchIntentItem(existing, fields);
      }
    }
    ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
    render();
    els.jsonModal.classList.add("hidden");
  } catch (err) {
    els.rawJsonError.textContent = err.message;
  }
}
