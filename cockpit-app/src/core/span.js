/**
 * @fileoverview Time-span parsing, normalization, and comparison for PIs (`PI 26.8`),
 * quarters (`Q3 2027`), month names, and ISO/slash dates, backed by `store.piCalendar`.
 *
 * Guidelines & Agent Considerations:
 * - Shared across `intent/`, `roadmap.js`, and `integrations/jiraAdapter.js`; keep it
 *   free of DOM access and plane-specific imports.
 * - `normalizeSpanInput(raw, refStartRaw)` resolves ambiguous inputs (e.g. `"PI 8"`, `"Q3"`,
 *   `"Nov 26"`, `"9/26"`) forward relative to today and optionally bumps past `refStartRaw`.
 * - Update both `normalizeSpanInput` and `parseSpanTimestamp` if adding new span formats.
 */

import { store } from "./state.js";
import { getLocalDateStr } from "./utils.js";

export function getCurrentSprint(todayStr = getLocalDateStr(0)) {
  if (!store.piCalendar.length) return null;
  return store.piCalendar.find((s) => s.startDate <= todayStr && todayStr <= s.endDate) || null;
}

export function compareSpanValues(aRaw, bRaw) {
  const a = (aRaw || "").trim();
  const b = (bRaw || "").trim();
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const aTs = parseSpanTimestamp(a);
  const bTs = parseSpanTimestamp(b);
  if (aTs !== null && bTs !== null && aTs !== bTs) {
    return aTs - bTs;
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function normalizeSpanInput(raw, refStartRaw = "") {
  const val = (raw || "").trim();
  if (!val) return "";

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentQ = Math.floor(currentMonth / 3) + 1;
  const refStartTs = refStartRaw ? parseSpanTimestamp(normalizeSpanInput(refStartRaw), false) : null;

  const bumpIfBeforeRef = (candidate, bumpFn) => {
    if (refStartTs === null) return candidate;
    const candTs = parseSpanTimestamp(candidate, true);
    if (candTs !== null && candTs < refStartTs) {
      return bumpFn(candidate);
    }
    return candidate;
  };

  // Ambiguous PI without year prefix: e.g. "PI 8" -> "PI 27.8"
  const piShortMatch = val.match(/^PI\s*([1-9])$/i);
  if (piShortMatch) {
    const piNum = Number(piShortMatch[1]);
    const curSprint = getCurrentSprint();
    let curPiYear = currentYear % 100;
    let curPiNum = 0;
    if (curSprint && curSprint.pi) {
      const parts = curSprint.pi.split(".");
      if (parts.length === 2) {
        curPiYear = Number(parts[0]);
        curPiNum = Number(parts[1]);
      }
    }
    const targetYear = piNum <= curPiNum ? curPiYear + 1 : curPiYear;
    return bumpIfBeforeRef(`PI ${targetYear}.${piNum}`, () => `PI ${targetYear + 1}.${piNum}`);
  }

  // Ambiguous quarter without year: e.g. "Q3" -> "Q3 2027"
  const qShortMatch = val.match(/^Q([1-4])$/i);
  if (qShortMatch) {
    const qNum = Number(qShortMatch[1]);
    const year = qNum < currentQ ? currentYear + 1 : currentYear;
    return bumpIfBeforeRef(`Q${qNum} ${year}`, () => `Q${qNum} ${year + 1}`);
  }

  // Ambiguous month (+ optional day) without year: e.g. "Nov 26" -> "Nov 26 2026"
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const mShortMatch = val.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?$/i);
  if (mShortMatch) {
    const monthIdx = months.indexOf(mShortMatch[1].toLowerCase());
    const year = monthIdx < currentMonth ? currentYear + 1 : currentYear;
    const monthWord = mShortMatch[1].charAt(0).toUpperCase() + mShortMatch[1].slice(1).toLowerCase();
    const base = mShortMatch[2] ? `${monthWord} ${Number(mShortMatch[2])} ${year}` : `${monthWord} ${year}`;
    return bumpIfBeforeRef(base, () =>
      mShortMatch[2] ? `${monthWord} ${Number(mShortMatch[2])} ${year + 1}` : `${monthWord} ${year + 1}`
    );
  }

  // Ambiguous slash date without year: e.g. "9/26" -> "9/26/2027"
  const slashShortMatch = val.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (slashShortMatch) {
    const month = Number(slashShortMatch[1]);
    const day = Number(slashShortMatch[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const year = month - 1 < currentMonth ? currentYear + 1 : currentYear;
      return bumpIfBeforeRef(`${slashShortMatch[1]}/${slashShortMatch[2]}/${year}`, () =>
        `${slashShortMatch[1]}/${slashShortMatch[2]}/${year + 1}`
      );
    }
  }

  return val;
}

export function parseSpanTimestamp(val, isEnd = false) {
  if (!val) return null;
  const currentYear = new Date().getFullYear();

  // PI: e.g. "PI 26.8" or "26.8"
  const piMatch = val.match(/\b(\d{2}\.[1-9])\b/);
  if (piMatch && store.piCalendar.length) {
    const matching = store.piCalendar.filter((s) => s.pi === piMatch[1]);
    if (matching.length) {
      const edge = isEnd ? matching[matching.length - 1].endDate : matching[0].startDate;
      return new Date(edge + "T00:00:00").getTime();
    }
  }

  // Quarter: e.g. "Q4", "Q1 2027", "2026 Q4"
  const qMatch = val.match(/\bQ([1-4])\b/i);
  if (qMatch) {
    const yMatch = val.match(/\b(20\d{2})\b/);
    const year = yMatch ? Number(yMatch[1]) : currentYear;
    const startMonth = (Number(qMatch[1]) - 1) * 3;
    return isEnd
      ? new Date(year, startMonth + 3, 0).getTime()
      : new Date(year, startMonth, 1).getTime();
  }

  // Month name (with optional day & year): e.g. "Nov", "Nov 26", "Dec 20, 2026"
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const mMatch = val.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?(?:[,\s]+(20\d{2}))?\b/i);
  if (mMatch) {
    const monthIdx = months.indexOf(mMatch[1].toLowerCase());
    const year = mMatch[3] ? Number(mMatch[3]) : currentYear;
    if (mMatch[2]) {
      return new Date(year, monthIdx, Number(mMatch[2])).getTime();
    }
    return isEnd
      ? new Date(year, monthIdx + 1, 0).getTime()
      : new Date(year, monthIdx, 1).getTime();
  }

  // Numeric dates: YYYY-MM-DD or MM/DD(/YYYY)
  const isoMatch = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])).getTime();
  }
  const slashMatch = val.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (slashMatch) {
    let year = slashMatch[3] ? Number(slashMatch[3]) : currentYear;
    if (year < 100) year += 2000;
    return new Date(year, Number(slashMatch[1]) - 1, Number(slashMatch[2])).getTime();
  }

  return null;
}

export function getQuarterDateRange(quarterNum, year) {
  const startMonth = (quarterNum - 1) * 3;
  return {
    startTs: new Date(year, startMonth, 1).getTime(),
    endTs: new Date(year, startMonth + 3, 0).getTime(),
  };
}

export function getRollingQuarterYear(quarterNum, now = new Date()) {
  const currentYear = now.getFullYear();
  const currentQ = Math.floor(now.getMonth() / 3) + 1;
  return quarterNum < currentQ ? currentYear + 1 : currentYear;
}

export function getDominantQuarter(val) {
  const startTs = parseSpanTimestamp(val, false);
  const endTs = parseSpanTimestamp(val, true);
  if (startTs === null || endTs === null) return null;

  const loTs = Math.min(startTs, endTs);
  const hiTs = Math.max(startTs, endTs);
  const startDate = new Date(loTs);
  const endDate = new Date(hiTs);

  let idx = startDate.getFullYear() * 4 + Math.floor(startDate.getMonth() / 3);
  const endIdx = endDate.getFullYear() * 4 + Math.floor(endDate.getMonth() / 3);

  let best = null;
  let bestOverlap = -1;
  const DAY_MS = 86400000;

  while (idx <= endIdx) {
    const year = Math.floor(idx / 4);
    const quarter = (idx % 4) + 1;
    const { startTs: qStart, endTs: qEnd } = getQuarterDateRange(quarter, year);
    const overlap = Math.min(hiTs, qEnd) - Math.max(loTs, qStart) + DAY_MS;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = { quarter, year };
    }
    idx += 1;
  }

  return best;
}

export function doesIntentMatchQuarter(item, targetQuarterNum, now = new Date()) {
  const targetYear = getRollingQuarterYear(targetQuarterNum, now);
  const targetIdx = targetYear * 4 + (targetQuarterNum - 1);

  const startDom = getDominantQuarter(item?.start || "");
  const endDom = getDominantQuarter(item?.end || item?.start || "");

  if (startDom && endDom) {
    const startIdx = startDom.year * 4 + (startDom.quarter - 1);
    const endIdx = endDom.year * 4 + (endDom.quarter - 1);
    const lo = Math.min(startIdx, endIdx);
    const hi = Math.max(startIdx, endIdx);
    return targetIdx >= lo && targetIdx <= hi;
  }

  if (startDom || endDom) {
    const only = startDom || endDom;
    return only.year * 4 + (only.quarter - 1) === targetIdx;
  }

  const spanText = [item?.start, item?.end, item?.horizon].filter(Boolean).join(" ").toLowerCase();
  return spanText.includes(`q${targetQuarterNum}`);
}
