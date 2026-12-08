/**
 * @fileoverview Intent domain store (`intent.json`): localStorage/folder persistence,
 * search/horizon/status filtering, JSON export, import normalization, and Raw JSON modal.
 *
 * Guidelines & Agent Considerations:
 * - `normalizeImportedJson()` accepts both `{ operatingFocus, intents }` and a legacy
 *   plain array `[...]` of intents—preserve this compatibility when changing schema.
 * - `persistState()` writes to both `CockpitEnv.storage`/`localStorage` and `intent.json`
 *   in any connected local folder.
 */

import { fetchCollection, saveCollection } from "../../core/env.js";
import { store, ui, els, STORAGE_KEY, writeFolderJson } from "../../core/state.js";
import { downloadJson } from "../../core/utils.js";
import { compareSpanValues, doesIntentMatchQuarter } from "../../core/span.js";
import { stripHtml } from "../../core/richText.js";
import { render } from "../../ui/navigation.js";

export async function loadState() {
  try {
    const parsed = await fetchCollection("intent", STORAGE_KEY);
    if (Array.isArray(parsed)) {
      return normalizeImportedJson(parsed);
    }
    if (parsed && Array.isArray(parsed.intents)) {
      return {
        operatingFocus: typeof parsed.operatingFocus === "string" ? parsed.operatingFocus : "",
        intents: parsed.intents,
      };
    }
  } catch (err) {
    console.warn("Could not load intent collection, starting empty.", err);
  }
  return { operatingFocus: "", intents: [] };
}

export async function persistState() {
  await saveCollection("intent", store.state, STORAGE_KEY);
  await writeFolderJson("intent.json", store.state);
}

export function getFilteredIntents() {
  return store.state.intents
    .filter((item) => {
      if (ui.horizonFilter !== "all") {
        const qMatch = String(ui.horizonFilter).match(/^q([1-4])$/i);
        if (qMatch) {
          if (!doesIntentMatchQuarter(item, Number(qMatch[1]))) return false;
        } else {
          const spanText = [item.start, item.end, item.horizon].filter(Boolean).join(" ").toLowerCase();
          if (!spanText.includes(ui.horizonFilter)) return false;
        }
      }
      if (ui.statusFilter !== "all" && item.status !== ui.statusFilter) return false;
      if (ui.searchQuery) {
        const hay = [
          item.title,
          item.team,
          item.product,
          item.engLead,
          item.why,
          stripHtml(item.scope || ""),
          item.waitingOn,
          ...(item.docs || []).map((d) => d.name),
          ...(item.epics || []).map((e) => `${e.key || e} ${e.summary || ""}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => compareSpanValues(a.start, b.start) || compareSpanValues(a.end, b.end));
}

export function exportJsonFile() {
  downloadJson("intent.json", store.state);
}

export function normalizeImportedJson(parsed) {
  if (Array.isArray(parsed)) {
    return {
      operatingFocus: store.state.operatingFocus || "",
      intents: parsed.map((item, idx) => ({
        id: item.id || `int-${idx}-${Date.now().toString(36)}`,
        title: item.title || item.name || "Untitled Intent",
        start: item.start || "",
        end: item.end || "",
        sdlcStage: item.sdlcStage || "",
        status: item.status || "not-started",
        product: item.product || "",
        team: item.team || "",
        engLead: item.engLead || "",
        why: item.why || item.description || "",
        scope: item.scope || "",
        waitingOn: item.waitingOn || "",
        docs: Array.isArray(item.docs)
          ? item.docs.map((d, dIdx) => ({
              id: d.id || `doc-${idx}-${dIdx}-${Date.now().toString(36)}`,
              name: d.name || "",
              url: d.url || "",
            }))
          : [],
        updatedAt: item.updatedAt || new Date().toISOString(),
      })),
    };
  }
  if (parsed && Array.isArray(parsed.intents)) {
    return {
      operatingFocus: parsed.operatingFocus || "",
      intents: parsed.intents,
    };
  }
  throw new Error("Expected an array or an object with an 'intents' array.");
}

export function openRawJsonModal() {
  els.rawJsonError.textContent = "";
  els.rawJsonTextarea.value = JSON.stringify(store.state, null, 2);
  els.jsonModal.classList.remove("hidden");
}

export function applyRawJson() {
  try {
    const parsed = normalizeImportedJson(JSON.parse(els.rawJsonTextarea.value));
    store.state = parsed;
    ui.selectedId = store.state.intents[0] ? store.state.intents[0].id : null;
    persistState();
    render();
    els.jsonModal.classList.add("hidden");
  } catch (err) {
    els.rawJsonError.textContent = err.message;
  }
}
