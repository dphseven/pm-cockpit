/**
 * @fileoverview Pure, DOM-light shared utilities: local date formatting, HTML escaping,
 * URL safety checks, JSON file download, product grouping, and epic list normalization.
 *
 * Guidelines & Agent Considerations:
 * - Keep functions here pure and side-effect-free (except `downloadJson` browser trigger).
 * - Always use `escapeHtml()` before interpolating user/external strings into `innerHTML`,
 *   and `isSafeUrl()` before rendering user-supplied links.
 * - `groupItemsByProduct` returns `{ label, key, items }[]` sorted alphabetically with
 *   `"Other / Ungrouped"` (`__ungrouped__`) last.
 */

export function getLocalDateStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getRollingQuarters() {
  const currentQ = Math.floor(new Date().getMonth() / 3);
  return [0, 1, 2, 3].map((offset) => ((currentQ + offset) % 4) + 1);
}

export function groupItemsByProduct(items, getProduct) {
  const groupsMap = new Map();
  items.forEach((entry) => {
    const raw = (getProduct(entry) || "").trim();
    const key = raw.toLowerCase();
    if (!groupsMap.has(key)) {
      groupsMap.set(key, { label: raw || "Other / Ungrouped", key: key || "__ungrouped__", items: [] });
    }
    groupsMap.get(key).items.push(entry);
  });
  return Array.from(groupsMap.values()).sort((a, b) => {
    if (a.key === "__ungrouped__") return 1;
    if (b.key === "__ungrouped__") return -1;
    return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
  });
}

export function isSafeUrl(url) {
  return /^https?:\/\//i.test(url);
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatSpan(item) {
  if (item.start && item.end) {
    return item.start === item.end ? item.start : `${item.start} → ${item.end}`;
  }
  if (item.start || item.end) return item.start || item.end;
  if (item.horizon) return item.horizon.toUpperCase();
  return "";
}

export function formatStatus(s) {
  return {
    "not-started": "Not Started",
    "on-track": "On Track",
    "at-risk": "At Risk",
    blocked: "Blocked",
    paused: "Paused",
    done: "Done",
    canceled: "Canceled",
  }[s] || s;
}

export const SDLC_STAGE_ORDER = [
  "backlog",
  "ideation",
  "refinement",
  "dev-test",
  "launch",
  "post-launch",
];

export function formatSdlcStage(stage) {
  return {
    backlog: "Backlog",
    ideation: "Ideation",
    refinement: "Refinement",
    "dev-test": "Dev/Test",
    launch: "Launch",
    "post-launch": "Post-Launch",
  }[stage] || stage || "";
}

export function groupItemsByStage(items) {
  const buckets = new Map();
  items.forEach((item) => {
    const key = SDLC_STAGE_ORDER.includes(item.sdlcStage) ? item.sdlcStage : "__unstaged__";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  });

  const groups = [];
  SDLC_STAGE_ORDER.forEach((stage) => {
    if (buckets.has(stage)) {
      groups.push({ key: stage, label: formatSdlcStage(stage), items: buckets.get(stage) });
    }
  });
  if (buckets.has("__unstaged__")) {
    groups.push({ key: "__unstaged__", label: "Unstaged", items: buckets.get("__unstaged__") });
  }
  return groups;
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function normalizeEpicsList(epics) {
  const seen = new Set();
  const out = [];
  (epics || []).forEach((ep) => {
    const key = String(typeof ep === "string" ? ep : ep?.key || "").trim().toUpperCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    const piFallback = typeof ep === "object" && ep?.pi ? String(ep.pi).trim() : "";
    const start = typeof ep === "object" && ep?.start ? String(ep.start).trim() : piFallback;
    const end = typeof ep === "object" && ep?.end ? String(ep.end).trim() : piFallback;
    out.push({
      key,
      summary: typeof ep === "object" && ep?.summary ? String(ep.summary).trim() : "",
      start,
      end,
    });
  });
  return out;
}

export async function copyTextWithFeedback(text, btnEl) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (btnEl) {
      const original = btnEl.textContent;
      btnEl.textContent = "Copied ✓";
      setTimeout(() => {
        btnEl.textContent = original;
      }, 1800);
    }
  } catch (err) {
    console.warn("Clipboard copy failed:", err);
  }
}
