/**
 * @fileoverview Roadmap Gantt plane: PI/Sprint/Month/Custom date window calculation,
 * product grouping, collapsible Jira epic sub-rows, and quick-add intent popover.
 *
 * Guidelines & Agent Considerations:
 * - Reads `store.state.intents`, `store.jiraState`, and `store.piCalendar` directly;
 *   uses `getIssueBrowseUrl()` from `jiraAdapter.js` for epic links.
 * - Saving a quick-added intent delegates to `registerRoadmapIntentSaver()` (wired to
 *   `persistState` in `main.js`) so `roadmap.js` does not import `intentStore.js`.
 * - Time-to-grid percentage mapping (`mapTimeToGridPct`) assumes `win.columns` are sorted
 *   and contiguous.
 */

import { loadJiraAdapter } from "../core/adapterLoader.js";
import { store, ui, saveViewPrefs } from "../core/state.js";
import { getLocalDateStr, groupItemsByProduct, formatSpan, escapeHtml, normalizeEpicsList } from "../core/utils.js";
import { getCurrentSprint, compareSpanValues, normalizeSpanInput, parseSpanTimestamp } from "../core/span.js";
import { switchView, render } from "../ui/navigation.js";

const { getIssueBrowseUrl } = await loadJiraAdapter();

let persistIntentStateFn = null;

export function registerRoadmapIntentSaver(fn) {
  persistIntentStateFn = fn;
}

function getRoadmapMonthOptions() {
  const now = new Date();
  const opts = [];
  for (let offset = -6; offset <= 24; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    const val = `${y}-${String(m + 1).padStart(2, "0")}`;
    opts.push({
      value: val,
      label: d.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
      year: y,
      month: m,
    });
  }
  return opts;
}

function getCustomSelectConfig(mode = ui.roadmapCustomMode) {
  if (mode === "pi") {
    const groups = getRoadmapPiGroups();
    const curSprint = getCurrentSprint();
    const curIdx = curSprint ? Math.max(0, groups.findIndex((g) => g.pi === curSprint.pi)) : 0;
    return {
      options: groups.map((g) => ({ value: g.pi, label: `PI ${g.pi}`, group: g })),
      startKey: "roadmapCustomPiStart",
      endKey: "roadmapCustomPiEnd",
      defaultStartIdx: curIdx,
      defaultSpan: 3,
    };
  }
  if (mode === "sprint") {
    const curSprint = getCurrentSprint();
    const curIdx = curSprint
      ? Math.max(0, store.piCalendar.findIndex((s) => s.pi === curSprint.pi && s.sprint === curSprint.sprint))
      : 0;
    return {
      options: store.piCalendar.map((s) => ({
        value: `${s.pi}|${s.sprint}`,
        label: `PI ${s.pi} · S${s.sprint}`,
        sprint: s,
      })),
      startKey: "roadmapCustomSprintStart",
      endKey: "roadmapCustomSprintEnd",
      defaultStartIdx: curIdx,
      defaultSpan: 5,
    };
  }
  if (mode === "month") {
    const opts = getRoadmapMonthOptions();
    const now = new Date();
    const curVal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const curIdx = Math.max(0, opts.findIndex((o) => o.value === curVal));
    return {
      options: opts,
      startKey: "roadmapCustomMonthStart",
      endKey: "roadmapCustomMonthEnd",
      defaultStartIdx: curIdx,
      defaultSpan: 5,
    };
  }
  return null;
}

export function ensureCustomRangeDefaults() {
  ["pi", "sprint", "month"].forEach((mode) => {
    const cfg = getCustomSelectConfig(mode);
    if (!cfg || !cfg.options.length) return;
    const { options, startKey, endKey, defaultStartIdx, defaultSpan } = cfg;
    if (!ui[startKey] || !options.some((o) => o.value === ui[startKey])) {
      const sIdx = Math.min(options.length - 1, Math.max(0, defaultStartIdx));
      ui[startKey] = options[sIdx].value;
      if (!ui[endKey] || !options.some((o) => o.value === ui[endKey])) {
        ui[endKey] = options[Math.min(options.length - 1, sIdx + defaultSpan)].value;
      }
    } else if (!ui[endKey] || !options.some((o) => o.value === ui[endKey])) {
      ui[endKey] = ui[startKey];
    }
  });
}

function updateCustomSelectRange(which, value) {
  const cfg = getCustomSelectConfig();
  if (!cfg || !cfg.options.length) return;
  const { options, startKey, endKey } = cfg;
  if (which === "start") {
    ui[startKey] = value;
    const sIdx = options.findIndex((o) => o.value === ui[startKey]);
    const eIdx = options.findIndex((o) => o.value === ui[endKey]);
    if (sIdx !== -1 && eIdx !== -1 && sIdx > eIdx) {
      ui[endKey] = ui[startKey];
    }
  } else {
    ui[endKey] = value;
    const sIdx = options.findIndex((o) => o.value === ui[startKey]);
    const eIdx = options.findIndex((o) => o.value === ui[endKey]);
    if (sIdx !== -1 && eIdx !== -1 && eIdx < sIdx) {
      ui[startKey] = ui[endKey];
    }
  }
}

export function populateCustomSelects() {
  const cfg = getCustomSelectConfig();
  const startSel = document.getElementById("rm-custom-sel-start");
  const endSel = document.getElementById("rm-custom-sel-end");
  if (!cfg || !startSel || !endSel) return;
  const optionsHtml = cfg.options
    .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
    .join("");
  startSel.innerHTML = optionsHtml;
  endSel.innerHTML = optionsHtml;
  if (ui[cfg.startKey]) startSel.value = ui[cfg.startKey];
  if (ui[cfg.endKey]) endSel.value = ui[cfg.endKey];
}

function addDaysToIso(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function shiftCustomRoadmap(delta) {
  const cfg = getCustomSelectConfig();
  if (cfg && cfg.options.length) {
    const { options, startKey, endKey } = cfg;
    const sIdx = options.findIndex((o) => o.value === ui[startKey]);
    const eIdx = options.findIndex((o) => o.value === ui[endKey]);
    if (sIdx === -1 || eIdx === -1) return;
    const span = Math.max(0, eIdx - sIdx);
    const nextStart = Math.min(Math.max(0, options.length - 1 - span), Math.max(0, sIdx + delta));
    ui[startKey] = options[nextStart].value;
    ui[endKey] = options[Math.min(options.length - 1, nextStart + span)].value;
  } else if (ui.roadmapCustomMode === "date") {
    const sMs = new Date(ui.roadmapCustomDateStart + "T00:00:00").getTime();
    const eMs = new Date(ui.roadmapCustomDateEnd + "T00:00:00").getTime();
    const spanDays = Math.max(1, Math.round((eMs - sMs) / 86400000) + 1);
    ui.roadmapCustomDateStart = addDaysToIso(ui.roadmapCustomDateStart, delta * spanDays);
    ui.roadmapCustomDateEnd = addDaysToIso(ui.roadmapCustomDateEnd, delta * spanDays);
  }
  syncRoadmapControls();
}

function resetCustomRoadmapToToday() {
  const cfg = getCustomSelectConfig();
  if (cfg && cfg.options.length) {
    const { options, startKey, endKey, defaultStartIdx, defaultSpan } = cfg;
    const sIdx = options.findIndex((o) => o.value === ui[startKey]);
    const eIdx = options.findIndex((o) => o.value === ui[endKey]);
    const span = sIdx !== -1 && eIdx !== -1 ? Math.max(0, eIdx - sIdx) : defaultSpan;
    const startIdx = Math.min(Math.max(0, options.length - 1 - span), Math.max(0, defaultStartIdx));
    ui[startKey] = options[startIdx].value;
    ui[endKey] = options[Math.min(options.length - 1, startIdx + span)].value;
  } else if (ui.roadmapCustomMode === "date") {
    const sMs = new Date(ui.roadmapCustomDateStart + "T00:00:00").getTime();
    const eMs = new Date(ui.roadmapCustomDateEnd + "T00:00:00").getTime();
    const spanDays = Math.max(1, Math.round((eMs - sMs) / 86400000));
    const todayIso = getLocalDateStr(0);
    ui.roadmapCustomDateStart = todayIso;
    ui.roadmapCustomDateEnd = addDaysToIso(todayIso, spanDays);
  }
  syncRoadmapControls();
}

export function syncRoadmapControls() {
  ensureCustomRangeDefaults();
  document.querySelectorAll("#roadmap-tl-spans .seg-btn[data-span]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.span === ui.roadmapSpan);
  });
  const customBar = document.getElementById("roadmap-custom-bar");
  if (customBar) {
    customBar.classList.toggle("hidden", !(ui.roadmapSpan === "custom" && ui.roadmapCustomOpen));
  }
  const addPopover = document.getElementById("roadmap-add-popover");
  if (addPopover) {
    addPopover.classList.toggle("hidden", !ui.roadmapAddOpen);
  }
  document.querySelectorAll("#roadmap-custom-mode .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === ui.roadmapCustomMode);
  });
  const isDateMode = ui.roadmapCustomMode === "date";
  const selectInputs = document.getElementById("rm-custom-select-inputs");
  const dateInputs = document.getElementById("rm-custom-date-inputs");
  if (selectInputs) selectInputs.classList.toggle("hidden", isDateMode);
  if (dateInputs) dateInputs.classList.toggle("hidden", !isDateMode);

  if (!isDateMode) {
    populateCustomSelects();
  }

  const dateStartEl = document.getElementById("rm-custom-date-start");
  const dateEndEl = document.getElementById("rm-custom-date-end");
  if (dateStartEl) dateStartEl.value = ui.roadmapCustomDateStart;
  if (dateEndEl) dateEndEl.value = ui.roadmapCustomDateEnd;

  const compBtn = document.getElementById("btn-rm-tl-compressed");
  if (compBtn) {
    compBtn.classList.toggle("active", ui.roadmapCompressed);
    compBtn.setAttribute("aria-pressed", ui.roadmapCompressed ? "true" : "false");
  }
  const epicsBtn = document.getElementById("btn-rm-tl-epics");
  if (epicsBtn) {
    epicsBtn.classList.toggle("active", ui.roadmapShowAllEpics);
    epicsBtn.setAttribute("aria-pressed", ui.roadmapShowAllEpics ? "true" : "false");
  }
  const rmProductBtn = document.getElementById("btn-rm-tl-group-product");
  if (rmProductBtn) {
    rmProductBtn.classList.toggle("active", ui.roadmapGroupByProduct);
    rmProductBtn.setAttribute("aria-pressed", ui.roadmapGroupByProduct ? "true" : "false");
  }
  const doneBtn = document.getElementById("btn-rm-tl-done");
  if (doneBtn) {
    doneBtn.classList.toggle("active", ui.roadmapShowDone);
    doneBtn.setAttribute("aria-pressed", ui.roadmapShowDone ? "true" : "false");
  }
}

function getRoadmapIntents() {
  const q = ui.activeView === "roadmap" ? ui.searchQuery : "";
  return store.state.intents
    .filter((item) => {
      if (!ui.roadmapShowDone && (item.status === "done" || item.status === "canceled")) return false;
      if (q) {
        const hay = [item.title, item.team, item.engLead, item.why, item.waitingOn, item.start, item.end]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => compareSpanValues(a.start, b.start) || compareSpanValues(a.end, b.end));
}

function getRoadmapPiGroups() {
  const groups = [];
  const byPi = new Map();
  store.piCalendar.forEach((s) => {
    if (!byPi.has(s.pi)) {
      const g = { pi: s.pi, sprints: [] };
      byPi.set(s.pi, g);
      groups.push(g);
    }
    byPi.get(s.pi).sprints.push(s);
  });
  return groups;
}

function buildDateRangeColumns(startIso, endIso) {
  let sIso = startIso || getLocalDateStr(0);
  let eIso = endIso || sIso;
  if (eIso < sIso) [sIso, eIso] = [eIso, sIso];

  const [sy, sm, sd] = sIso.split("-").map(Number);
  const [ey, em, ed] = eIso.split("-").map(Number);
  const winStart = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
  const winEnd = new Date(ey, em - 1, ed, 23, 59, 59, 999);
  const startMs = winStart.getTime();
  const endMs = winEnd.getTime();
  const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000));
  const columns = [];

  if (totalDays <= 21) {
    for (let d = 0; d < totalDays; d++) {
      const cStart = new Date(sy, sm - 1, sd + d, 0, 0, 0, 0);
      const cEnd = new Date(sy, sm - 1, sd + d, 23, 59, 59, 999);
      columns.push({
        label: cStart.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        startMs: cStart.getTime(),
        endMs: Math.min(endMs, cEnd.getTime()),
      });
    }
  } else if (totalDays <= 90) {
    let cur = new Date(winStart);
    while (cur.getTime() <= endMs) {
      const nextEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 6, 23, 59, 59, 999);
      const clampedEnd = Math.min(endMs, nextEnd.getTime());
      columns.push({
        label: cur.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        startMs: cur.getTime(),
        endMs: clampedEnd,
      });
      cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7, 0, 0, 0, 0);
    }
  } else if (totalDays <= 400) {
    let cur = new Date(sy, sm - 1, 1, 0, 0, 0, 0);
    while (cur.getTime() <= endMs) {
      const mEnd = new Date(cur.getFullYear(), cur.getMonth() + 1, 0, 23, 59, 59, 999);
      columns.push({
        label: cur.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
        startMs: Math.max(startMs, cur.getTime()),
        endMs: Math.min(endMs, mEnd.getTime()),
      });
      cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1, 0, 0, 0, 0);
    }
  } else {
    const startQMonth = Math.floor((sm - 1) / 3) * 3;
    let cur = new Date(sy, startQMonth, 1, 0, 0, 0, 0);
    while (cur.getTime() <= endMs) {
      const qEnd = new Date(cur.getFullYear(), cur.getMonth() + 3, 0, 23, 59, 59, 999);
      const qNum = Math.floor(cur.getMonth() / 3) + 1;
      columns.push({
        label: `Q${qNum} ${cur.getFullYear()}`,
        startMs: Math.max(startMs, cur.getTime()),
        endMs: Math.min(endMs, qEnd.getTime()),
      });
      cur = new Date(cur.getFullYear(), cur.getMonth() + 3, 1, 0, 0, 0, 0);
    }
  }

  const fmtFull = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return {
    startMs,
    endMs,
    rangeLabel: `${fmtFull(winStart)} – ${fmtFull(winEnd)}`,
    columns,
  };
}

function getRoadmapWindow() {
  const now = new Date();
  const fmtRange = (d) => d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const toStartMs = (iso) => new Date(iso + "T00:00:00").getTime();
  const toEndMs = (iso) => new Date(iso + "T23:59:59").getTime();

  if (ui.roadmapSpan === "custom") {
    ensureCustomRangeDefaults();
    if (ui.roadmapCustomMode === "pi" && store.piCalendar.length) {
      const piGroups = getRoadmapPiGroups();
      let sIdx = piGroups.findIndex((g) => g.pi === ui.roadmapCustomPiStart);
      let eIdx = piGroups.findIndex((g) => g.pi === ui.roadmapCustomPiEnd);
      if (sIdx === -1) sIdx = 0;
      if (eIdx === -1) eIdx = sIdx;
      if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
      const slice = piGroups.slice(sIdx, eIdx + 1);
      if (slice.length === 1) {
        const g = slice[0];
        const columns = g.sprints.map((s) => ({
          label: `${s.pi} · S${s.sprint}`,
          startMs: toStartMs(s.startDate),
          endMs: toEndMs(s.endDate),
        }));
        const firstStart = g.sprints[0].startDate;
        const lastEnd = g.sprints[g.sprints.length - 1].endDate;
        return {
          startMs: toStartMs(firstStart),
          endMs: toEndMs(lastEnd),
          rangeLabel: `PI ${g.pi} (${fmtRange(new Date(firstStart + "T00:00:00"))} – ${fmtRange(new Date(lastEnd + "T00:00:00"))})`,
          columns,
        };
      }
      if (slice.length > 1) {
        const columns = slice.map((g) => ({
          label: `PI ${g.pi}`,
          startMs: toStartMs(g.sprints[0].startDate),
          endMs: toEndMs(g.sprints[g.sprints.length - 1].endDate),
        }));
        const firstStart = slice[0].sprints[0].startDate;
        const lastGroup = slice[slice.length - 1];
        const lastEnd = lastGroup.sprints[lastGroup.sprints.length - 1].endDate;
        return {
          startMs: toStartMs(firstStart),
          endMs: toEndMs(lastEnd),
          rangeLabel: `PI ${slice[0].pi} – PI ${lastGroup.pi} (${fmtRange(new Date(firstStart + "T00:00:00"))} – ${fmtRange(new Date(lastEnd + "T00:00:00"))})`,
          columns,
        };
      }
    }
    if (ui.roadmapCustomMode === "sprint" && store.piCalendar.length) {
      const cfg = getCustomSelectConfig("sprint");
      let sIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomSprintStart);
      let eIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomSprintEnd);
      if (sIdx === -1) sIdx = 0;
      if (eIdx === -1) eIdx = sIdx;
      if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
      const slice = cfg.options.slice(sIdx, eIdx + 1).map((o) => o.sprint);
      if (slice.length) {
        const columns = slice.map((s) => ({
          label: `${s.pi} · S${s.sprint}`,
          startMs: toStartMs(s.startDate),
          endMs: toEndMs(s.endDate),
        }));
        const first = slice[0];
        const last = slice[slice.length - 1];
        const spanLabel = slice.length === 1
          ? `PI ${first.pi} S${first.sprint}`
          : `PI ${first.pi} S${first.sprint} – PI ${last.pi} S${last.sprint}`;
        return {
          startMs: toStartMs(first.startDate),
          endMs: toEndMs(last.endDate),
          rangeLabel: `${spanLabel} (${fmtRange(new Date(first.startDate + "T00:00:00"))} – ${fmtRange(new Date(last.endDate + "T00:00:00"))})`,
          columns,
        };
      }
    }
    if (ui.roadmapCustomMode === "month") {
      const cfg = getCustomSelectConfig("month");
      let sIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomMonthStart);
      let eIdx = cfg.options.findIndex((o) => o.value === ui.roadmapCustomMonthEnd);
      if (sIdx === -1) sIdx = 0;
      if (eIdx === -1) eIdx = sIdx;
      if (sIdx > eIdx) [sIdx, eIdx] = [eIdx, sIdx];
      const slice = cfg.options.slice(sIdx, eIdx + 1);
      const columns = slice.map((m) => {
        const mStart = new Date(m.year, m.month, 1, 0, 0, 0, 0);
        const mEnd = new Date(m.year, m.month + 1, 0, 23, 59, 59, 999);
        return {
          label: mStart.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
          startMs: mStart.getTime(),
          endMs: mEnd.getTime(),
        };
      });
      const first = columns[0];
      const last = columns[columns.length - 1];
      return {
        startMs: first.startMs,
        endMs: last.endMs,
        rangeLabel: slice.length === 1
          ? slice[0].label
          : `${slice[0].label} – ${slice[slice.length - 1].label}`,
        columns,
      };
    }
    return buildDateRangeColumns(ui.roadmapCustomDateStart, ui.roadmapCustomDateEnd);
  }

  if (ui.roadmapSpan === "now-next" && store.piCalendar.length) {
    const piGroups = getRoadmapPiGroups();
    const curSprint = getCurrentSprint();
    const curPiIdx = curSprint ? piGroups.findIndex((g) => g.pi === curSprint.pi) : 0;
    const baseIdx = Math.max(0, curPiIdx);
    const piCount = 2;
    const maxStart = Math.max(0, piGroups.length - piCount);
    const startIdx = Math.min(maxStart, Math.max(0, baseIdx + ui.roadmapOffset));
    const slice = piGroups.slice(startIdx, startIdx + piCount);

    if (slice.length) {
      const sprints = slice.flatMap((g) => g.sprints);
      const columns = sprints.map((s) => ({
        label: `${s.pi} · S${s.sprint}`,
        startMs: toStartMs(s.startDate),
        endMs: toEndMs(s.endDate),
      }));
      const first = sprints[0];
      const last = sprints[sprints.length - 1];
      const firstGroup = slice[0];
      const lastGroup = slice[slice.length - 1];
      return {
        startMs: toStartMs(first.startDate),
        endMs: toEndMs(last.endDate),
        rangeLabel: `PI ${firstGroup.pi} – PI ${lastGroup.pi} (${fmtRange(new Date(first.startDate + "T00:00:00"))} – ${fmtRange(new Date(last.endDate + "T00:00:00"))})`,
        columns,
      };
    }
  }

  if (ui.roadmapSpan === "long-term") {
    const curQStartMonth = Math.floor(now.getMonth() / 3) * 3;
    const winStart = new Date(now.getFullYear(), curQStartMonth + ui.roadmapOffset * 3, 1);
    const winEnd = new Date(winStart.getFullYear(), winStart.getMonth() + 18, 0, 23, 59, 59);
    const columns = [];
    for (let i = 0; i < 6; i++) {
      const qStart = new Date(winStart.getFullYear(), winStart.getMonth() + i * 3, 1);
      const qEnd = new Date(qStart.getFullYear(), qStart.getMonth() + 3, 0, 23, 59, 59);
      const qNum = Math.floor(qStart.getMonth() / 3) + 1;
      columns.push({
        label: `Q${qNum} ${qStart.getFullYear()}`,
        startMs: qStart.getTime(),
        endMs: qEnd.getTime(),
      });
    }
    return {
      startMs: winStart.getTime(),
      endMs: winEnd.getTime(),
      rangeLabel: `${fmtRange(winStart)} – ${fmtRange(winEnd)}`,
      columns,
    };
  }

  const winStart = new Date(now.getFullYear(), now.getMonth() + ui.roadmapOffset, 1);
  const winEnd = new Date(winStart.getFullYear(), winStart.getMonth() + 6, 0, 23, 59, 59);
  const columns = [];
  for (let i = 0; i < 6; i++) {
    const mStart = new Date(winStart.getFullYear(), winStart.getMonth() + i, 1);
    const mEnd = new Date(mStart.getFullYear(), mStart.getMonth() + 1, 0, 23, 59, 59);
    columns.push({
      label: mStart.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
      startMs: mStart.getTime(),
      endMs: mEnd.getTime(),
    });
  }
  return {
    startMs: winStart.getTime(),
    endMs: winEnd.getTime(),
    rangeLabel: `${fmtRange(winStart)} – ${fmtRange(winEnd)}`,
    columns,
  };
}

function buildRoadmapSlideHeader(rangeLabel) {
  return `
    <div class="roadmap-slide-header">
      <div class="roadmap-slide-eyebrow">PRODUCT ROADMAP · ${escapeHtml(rangeLabel)}</div>
      <div class="roadmap-legend">
        <span class="rm-legend-item"><span class="rm-dot status-not-started"></span>Not Started</span>
        <span class="rm-legend-item"><span class="rm-dot status-on-track"></span>On Track</span>
        <span class="rm-legend-item"><span class="rm-dot status-at-risk"></span>At Risk</span>
        <span class="rm-legend-item"><span class="rm-dot status-blocked"></span>Blocked</span>
        <span class="rm-legend-item"><span class="rm-dot status-paused"></span>Paused</span>
        ${ui.roadmapShowDone ? `<span class="rm-legend-item"><span class="rm-dot status-done"></span>Done</span><span class="rm-legend-item"><span class="rm-dot status-canceled"></span>Canceled</span>` : ""}
      </div>
    </div>
  `;
}

function openIntentFromRoadmap(intentId) {
  ui.selectedId = intentId;
  switchView("intent");
}

function mapTimeToGridPct(ts, columns) {
  const n = columns.length;
  if (!n) return 0;
  if (ts <= columns[0].startMs) return 0;
  if (ts >= columns[n - 1].endMs) return 100;
  for (let i = 0; i < n; i++) {
    const c = columns[i];
    if (ts <= c.endMs) {
      if (ts <= c.startMs) return (i / n) * 100;
      const frac = (ts - c.startMs) / Math.max(1, c.endMs - c.startMs);
      return ((i + frac) / n) * 100;
    }
  }
  return 100;
}

export function renderRoadmap() {
  const canvas = document.getElementById("roadmap-timeline-canvas");
  if (!canvas) return;

  const win = getRoadmapWindow();
  const items = getRoadmapIntents();
  const todayMs = Date.now();
  const todayPct = todayMs >= win.startMs && todayMs <= win.endMs
    ? mapTimeToGridPct(todayMs, win.columns)
    : null;

  const scheduled = [];
  const unscheduled = [];
  items.forEach((item) => {
    const sMs = parseSpanTimestamp(item.start, false);
    const eMs = parseSpanTimestamp(item.end, true);
    let startMs = sMs ?? eMs;
    let endMs = eMs ?? (sMs !== null ? parseSpanTimestamp(item.start, true) : null);
    if (startMs === null || endMs === null) {
      unscheduled.push(item);
      return;
    }
    if (endMs < startMs) [startMs, endMs] = [endMs, startMs];
    if (endMs < win.startMs || startMs > win.endMs) return;
    const leftPct = mapTimeToGridPct(Math.max(startMs, win.startMs), win.columns);
    const rightPct = mapTimeToGridPct(Math.min(endMs, win.endMs), win.columns);
    const widthPct = Math.max(3, rightPct - leftPct);
    scheduled.push({ item, leftPct, widthPct });
  });

  const colHeadersHtml = win.columns
    .map((c) => `<div class="rm-gantt-col-hdr">${escapeHtml(c.label)}</div>`)
    .join("");
  const gridColsStyle = `grid-template-columns: repeat(${win.columns.length}, minmax(0, 1fr));`;

  let rowsHtml = "";
  if (!scheduled.length && !unscheduled.length) {
    rowsHtml = `<div class="roadmap-empty">No intents match the current filter.</div>`;
  } else if (ui.roadmapGroupByProduct) {
    const groups = groupItemsByProduct(scheduled, (entry) => entry.item.product);
    groups.forEach((group) => {
      rowsHtml += `
        <div class="rm-group-header">
          <span>${escapeHtml(group.label)}</span>
          <span class="rm-group-count">${group.items.length}</span>
        </div>
      `;
      group.items.forEach((entry) => {
        rowsHtml += buildTimelineRowHtml(entry, win, gridColsStyle, todayPct);
      });
    });
  } else {
    scheduled.forEach((entry) => {
      rowsHtml += buildTimelineRowHtml(entry, win, gridColsStyle, todayPct);
    });
  }

  let unscheduledHtml = "";
  if (unscheduled.length) {
    unscheduledHtml = `
      <div class="rm-unscheduled">
        <div class="rm-unscheduled-title">Not Slotted (${unscheduled.length})</div>
        <div class="rm-unscheduled-chips">
          ${unscheduled.map((it) => `
            <button type="button" class="rm-unscheduled-chip" data-intent-id="${escapeHtml(it.id)}">
              <span class="rm-dot status-${escapeHtml(it.status || "not-started")}"></span>
              <span>${escapeHtml(it.title || "Untitled Intent")}</span>
              ${it.team ? `<span class="muted">· ${escapeHtml(it.team)}</span>` : ""}
            </button>
          `).join("")}
        </div>
      </div>
    `;
  }

  const colTitle = ui.roadmapCompressed ? "Intent" : "Intent / Business Value";
  canvas.innerHTML = `
    ${buildRoadmapSlideHeader(win.rangeLabel)}
    <div class="rm-gantt-wrap${ui.roadmapCompressed ? " is-compressed" : ""}">
      <div class="rm-gantt-header">
        <div class="rm-gantt-label-hdr">${colTitle}</div>
        <div class="rm-gantt-cols" style="${gridColsStyle}">${colHeadersHtml}</div>
      </div>
      <div class="rm-gantt-body">
        ${rowsHtml}
      </div>
    </div>
    ${unscheduledHtml}
  `;

  canvas.querySelectorAll("[data-toggle-epics]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.toggleEpics;
      if (!id) return;
      if (ui.roadmapExpandedIntents.has(id)) {
        ui.roadmapExpandedIntents.delete(id);
      } else {
        ui.roadmapExpandedIntents.add(id);
      }
      renderRoadmap();
    });
  });

  canvas.querySelectorAll("[data-intent-id]").forEach((el) => {
    el.addEventListener("click", () => openIntentFromRoadmap(el.dataset.intentId));
  });
}

function buildTimelineRowHtml(entry, win, gridColsStyle, todayPct) {
  const colCount = win.columns.length;
  const { item, leftPct, widthPct } = entry;
  const spanText = formatSpan(item) || "Scheduled";
  const bizValue = (item.why || "").trim();
  const gridCells = Array.from({ length: colCount }, () => `<div class="rm-gantt-cell"></div>`).join("");
  const todayLine = todayPct !== null ? `<div class="rm-today-line" style="left: ${todayPct.toFixed(2)}%"></div>` : "";
  const epics = normalizeEpicsList(item.epics);
  const isExpanded = epics.length > 0 && ui.roadmapExpandedIntents.has(item.id);
  const expandBtn = epics.length > 0
    ? `<button type="button" class="rm-expand-btn" data-toggle-epics="${escapeHtml(item.id)}" aria-expanded="${isExpanded ? "true" : "false"}" title="${isExpanded ? "Collapse" : "Expand"} ${epics.length} ${epics.length === 1 ? "epic" : "epics"}">${isExpanded ? "▾" : "▸"} ${epics.length}</button>`
    : "";

  let html = `
    <div class="rm-gantt-row">
      <div class="rm-gantt-label">
        <div class="rm-row-title-line">
          <div class="rm-row-title" data-intent-id="${escapeHtml(item.id)}" title="${escapeHtml(item.title || "Click to open in Intent view")}">${escapeHtml(item.title || "Untitled Intent")}</div>
          ${expandBtn}
        </div>
        ${!ui.roadmapCompressed && bizValue ? `<div class="rm-row-meta" data-intent-id="${escapeHtml(item.id)}" title="${escapeHtml(bizValue)}">${escapeHtml(bizValue)}</div>` : ""}
      </div>
      <div class="rm-gantt-track" style="${gridColsStyle}">
        ${gridCells}
        ${todayLine}
        <div class="rm-bar status-${escapeHtml(item.status || "not-started")}" style="left: ${leftPct.toFixed(2)}%; width: ${widthPct.toFixed(2)}%;">
          <span class="rm-bar-text">${escapeHtml(spanText)}</span>
        </div>
      </div>
    </div>
  `;

  if (isExpanded) {
    const jiraByKey = new Map((store.jiraState?.issues || []).map((iss) => [String(iss.key || "").toUpperCase(), iss]));
    const baseUrl = store.jiraState.config?.baseUrl || "";
    epics.forEach((ep) => {
      const jiraIssue = jiraByKey.get(ep.key);
      const summary = ep.summary || jiraIssue?.summary || "";
      const statusLabel = jiraIssue?.status || "";
      const catClass = jiraIssue?.statusCategory ? `cat-${escapeHtml(jiraIssue.statusCategory)}` : "";
      const jiraUrl = jiraIssue?.url || getIssueBrowseUrl(baseUrl, ep.key);
      const keyHtml = jiraUrl
        ? `<a class="rm-epic-key" href="${escapeHtml(jiraUrl)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(ep.key)} in Jira">${escapeHtml(ep.key)}</a>`
        : `<span class="rm-epic-key" title="Configure Jira Base URL in Settings to link">${escapeHtml(ep.key)}</span>`;

      let barHtml = "";
      const hasOwnSpan = Boolean(ep.start || ep.end);
      if (hasOwnSpan) {
        const sMs = parseSpanTimestamp(ep.start, false);
        const eMs = parseSpanTimestamp(ep.end, true);
        let epStartMs = sMs ?? eMs;
        let epEndMs = eMs ?? (sMs !== null ? parseSpanTimestamp(ep.start, true) : null);
        if (epStartMs !== null && epEndMs !== null) {
          if (epEndMs < epStartMs) [epStartMs, epEndMs] = [epEndMs, epStartMs];
          if (epEndMs < win.startMs || epStartMs > win.endMs) {
            barHtml = `<span class="rm-epic-outside-note">Outside window (${escapeHtml(formatSpan(ep))})</span>`;
          } else {
            const epLeft = mapTimeToGridPct(Math.max(epStartMs, win.startMs), win.columns);
            const epRight = mapTimeToGridPct(Math.min(epEndMs, win.endMs), win.columns);
            const epWidth = Math.max(3, epRight - epLeft);
            barHtml = `
              <div class="rm-bar rm-epic-bar has-own-span ${catClass}" style="left: ${epLeft.toFixed(2)}%; width: ${epWidth.toFixed(2)}%;">
                <span class="rm-bar-text">${escapeHtml(formatSpan(ep) || ep.key)}</span>
              </div>
            `;
          }
        }
      }
      if (!barHtml) {
        barHtml = `
          <div class="rm-bar rm-epic-bar ${catClass}" style="left: ${leftPct.toFixed(2)}%; width: ${widthPct.toFixed(2)}%;">
            <span class="rm-bar-text">${escapeHtml(ep.key)}</span>
          </div>
        `;
      }

      html += `
        <div class="rm-gantt-row rm-epic-row" title="${escapeHtml(summary ? `${ep.key}: ${summary}` : ep.key)}">
          <div class="rm-gantt-label rm-epic-label">
            <div class="rm-epic-title">
              <span class="rm-epic-arrow">↳</span>
              ${keyHtml}
              ${summary ? `<span class="rm-epic-summary">${escapeHtml(summary)}</span>` : ""}
            </div>
            ${statusLabel ? `<span class="rm-epic-status ${catClass}">${escapeHtml(statusLabel)}</span>` : ""}
          </div>
          <div class="rm-gantt-track" style="${gridColsStyle}">
            ${gridCells}
            ${todayLine}
            ${barHtml}
          </div>
        </div>
      `;
    });
  }

  return html;
}

export function bindRoadmapEvents() {
  document.querySelectorAll("#roadmap-tl-spans .seg-btn[data-span]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.span === "custom") {
        ui.roadmapCustomOpen = ui.roadmapSpan === "custom" ? !ui.roadmapCustomOpen : true;
      } else {
        ui.roadmapCustomOpen = false;
      }
      ui.roadmapSpan = btn.dataset.span;
      ui.roadmapOffset = 0;
      syncRoadmapControls();
      renderRoadmap();
    });
  });
  document.addEventListener("click", (e) => {
    if (ui.roadmapCustomOpen) {
      const anchor = document.getElementById("roadmap-custom-anchor");
      if (anchor && !anchor.contains(e.target)) {
        ui.roadmapCustomOpen = false;
        syncRoadmapControls();
      }
    }
    if (ui.roadmapAddOpen) {
      const addAnchor = document.getElementById("roadmap-add-anchor");
      if (addAnchor && !addAnchor.contains(e.target)) {
        ui.roadmapAddOpen = false;
        syncRoadmapControls();
      }
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (ui.roadmapCustomOpen || ui.roadmapAddOpen)) {
      ui.roadmapCustomOpen = false;
      ui.roadmapAddOpen = false;
      syncRoadmapControls();
    }
  });
  document.getElementById("btn-rm-add")?.addEventListener("click", () => {
    ui.roadmapAddOpen = !ui.roadmapAddOpen;
    if (ui.roadmapAddOpen) ui.roadmapCustomOpen = false;
    syncRoadmapControls();
    if (ui.roadmapAddOpen) {
      const form = document.getElementById("roadmap-add-popover");
      form?.reset();
      document.getElementById("rm-add-title")?.focus();
    }
  });
  document.getElementById("btn-rm-add-cancel")?.addEventListener("click", () => {
    ui.roadmapAddOpen = false;
    syncRoadmapControls();
  });
  ["rm-add-start", "rm-add-end"].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener("blur", () => {
      const refStart = id === "rm-add-end" ? (document.getElementById("rm-add-start")?.value || "") : "";
      const normalized = normalizeSpanInput(el.value, refStart);
      if (normalized !== el.value) el.value = normalized;
    });
  });
  const addPopoverForm = document.getElementById("roadmap-add-popover");
  addPopoverForm?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      addPopoverForm.requestSubmit();
    }
  });
  addPopoverForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const titleEl = document.getElementById("rm-add-title");
    const startEl = document.getElementById("rm-add-start");
    const endEl = document.getElementById("rm-add-end");
    const whyEl = document.getElementById("rm-add-why");
    const title = (titleEl?.value || "").trim();
    if (!title) return;
    const normalizedStart = normalizeSpanInput(startEl?.value || "");
    const normalizedEnd = normalizeSpanInput(endEl?.value || "", normalizedStart);
    const newItem = {
      id: "int-" + Date.now().toString(36),
      title,
      start: normalizedStart,
      end: normalizedEnd,
      status: "not-started",
      team: (store.profileState.team || "").trim(),
      engLead: "",
      why: (whyEl?.value || "").trim(),
      waitingOn: "",
      docs: [],
      epics: [],
      updatedAt: new Date().toISOString(),
    };
    store.state.intents.unshift(newItem);
    ui.roadmapAddOpen = false;
    syncRoadmapControls();
    persistIntentStateFn?.();
    render();
  });
  document.getElementById("btn-rm-tl-prev")?.addEventListener("click", () => {
    if (ui.roadmapSpan === "custom") {
      shiftCustomRoadmap(-1);
    } else {
      ui.roadmapOffset -= 1;
    }
    renderRoadmap();
  });
  document.getElementById("btn-rm-tl-next")?.addEventListener("click", () => {
    if (ui.roadmapSpan === "custom") {
      shiftCustomRoadmap(1);
    } else {
      ui.roadmapOffset += 1;
    }
    renderRoadmap();
  });
  document.getElementById("btn-rm-tl-today")?.addEventListener("click", () => {
    if (ui.roadmapSpan === "custom") {
      resetCustomRoadmapToToday();
    } else {
      ui.roadmapOffset = 0;
    }
    renderRoadmap();
  });
  document.querySelectorAll("#roadmap-custom-mode .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.roadmapCustomMode = btn.dataset.mode;
      syncRoadmapControls();
      renderRoadmap();
    });
  });
  document.getElementById("rm-custom-sel-start")?.addEventListener("change", (e) => {
    updateCustomSelectRange("start", e.target.value);
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("rm-custom-sel-end")?.addEventListener("change", (e) => {
    updateCustomSelectRange("end", e.target.value);
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("rm-custom-date-start")?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    ui.roadmapCustomDateStart = e.target.value;
    if (ui.roadmapCustomDateEnd && ui.roadmapCustomDateStart > ui.roadmapCustomDateEnd) {
      ui.roadmapCustomDateEnd = ui.roadmapCustomDateStart;
    }
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("rm-custom-date-start")?.addEventListener("blur", (e) => {
    if (!e.target.value) {
      e.target.value = ui.roadmapCustomDateStart;
    }
  });
  document.getElementById("rm-custom-date-end")?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    ui.roadmapCustomDateEnd = e.target.value;
    if (ui.roadmapCustomDateStart && ui.roadmapCustomDateEnd < ui.roadmapCustomDateStart) {
      ui.roadmapCustomDateStart = ui.roadmapCustomDateEnd;
    }
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("rm-custom-date-end")?.addEventListener("blur", (e) => {
    if (!e.target.value) {
      e.target.value = ui.roadmapCustomDateEnd;
    }
  });
  document.getElementById("btn-rm-tl-group-product")?.addEventListener("click", () => {
    ui.roadmapGroupByProduct = !ui.roadmapGroupByProduct;
    saveViewPrefs();
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("btn-rm-tl-epics")?.addEventListener("click", () => {
    ui.roadmapShowAllEpics = !ui.roadmapShowAllEpics;
    if (ui.roadmapShowAllEpics) {
      getRoadmapIntents().forEach((it) => {
        if (normalizeEpicsList(it.epics).length > 0) {
          ui.roadmapExpandedIntents.add(it.id);
        }
      });
    } else {
      ui.roadmapExpandedIntents.clear();
    }
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("btn-rm-tl-compressed")?.addEventListener("click", () => {
    ui.roadmapCompressed = !ui.roadmapCompressed;
    saveViewPrefs();
    syncRoadmapControls();
    renderRoadmap();
  });
  document.getElementById("btn-rm-tl-done")?.addEventListener("click", () => {
    ui.roadmapShowDone = !ui.roadmapShowDone;
    saveViewPrefs();
    syncRoadmapControls();
    renderRoadmap();
  });
}
