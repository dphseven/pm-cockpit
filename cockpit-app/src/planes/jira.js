/**
 * @fileoverview Jira plane (`jira.json`): sprint pulse metrics, epic/blocked widgets,
 * Create Issue and Update Status modals, file import, and Settings form bindings.
 *
 * Guidelines & Agent Considerations:
 * - All Jira REST transport, auth dialects, endpoints, and payload/PI normalization are
 *   delegated to `/adapters/jiraAdapter.js` (default: `src/integrations/jiraAdapter.default.js`),
 *   loaded via `core/adapterLoader.js`. Keep this file focused on UI & local cache.
 * - Post-sync Intent updates (`syncJiraEpicsToIntents`, `assignEpicToIntent`) are invoked
 *   via `registerJiraHooks()` (wired in `main.js`) to avoid circular imports with `intent/`.
 */

import { ENV } from "../core/env.js";
import { commandClient } from "../core/commandClient.js";
import { loadJiraAdapter, getAdapterStatus } from "../core/adapterLoader.js";
import { store, ui, els } from "../core/state.js";
import { downloadJson, escapeHtml, getLocalDateStr } from "../core/utils.js";
import { sanitizeTodoHtml, stripHtml, attachRichTextBehaviors } from "../core/richText.js";
import { getCurrentSprint, parseSpanTimestamp } from "../core/span.js";
import { switchView, switchSettingsTab, renderSettings } from "../ui/navigation.js";

const {
  searchIssues,
  createIssue,
  updateIssueStatus,
  normalizeJiraPayload,
  getIssueBrowseUrl,
} = await loadJiraAdapter();

let jiraHooks = {};

export function registerJiraHooks(hooks) {
  jiraHooks = hooks || {};
}

export async function loadJira() {
  const envJira = ENV.jira || {};
  try {
    const parsed = await commandClient.getCollection("jira");
    if (parsed && Array.isArray(parsed.issues)) {
      const cfg = parsed.config || {};
      if (!cfg.baseUrl && envJira.defaultBaseUrl) cfg.baseUrl = envJira.defaultBaseUrl;
      if (!cfg.jql && envJira.defaultJql) cfg.jql = envJira.defaultJql;
      return {
        config: cfg,
        sprintEndDate: parsed.sprintEndDate || "",
        lastSyncedAt: parsed.lastSyncedAt || "",
        syncSource: parsed.syncSource || "",
        issues: parsed.issues,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    }
  } catch (err) {
    console.warn("Could not load jira collection.", err);
  }
  return {
    config: {
      baseUrl: envJira.defaultBaseUrl || "",
      jql: envJira.defaultJql || "assignee = currentUser() ORDER BY updated DESC",
      token: "",
    },
    lastSyncedAt: "",
    syncSource: "",
    issues: [],
    updatedAt: "",
  };
}

export async function persistJira() {
  try {
    const updated = await commandClient.patchSingleton("jira", {
      config: store.jiraState.config || {},
      issues: store.jiraState.issues || [],
      lastSyncedAt: store.jiraState.lastSyncedAt || "",
      syncSource: store.jiraState.syncSource || "",
      expectedUpdatedAt: typeof store.jiraState.updatedAt === "string" ? store.jiraState.updatedAt : "",
    });
    if (updated && typeof updated.updatedAt === "string") {
      store.jiraState.updatedAt = updated.updatedAt;
    }
  } catch (err) {
    console.warn("Could not save jira collection:", err);
  }
}

export function openJiraSettings() {
  switchView("settings");
  switchSettingsTab("jira");
  els.jiraBaseUrl?.focus();
}

export function saveJiraConfigFromInputs() {
  store.jiraState.config = {
    ...(store.jiraState.config || {}),
    baseUrl: (els.jiraBaseUrl?.value || "").trim().replace(/\/+$/, ""),
    defaultProject: (els.jiraDefaultProject?.value || "").trim().toUpperCase(),
    jql: (els.jiraJql?.value || "").trim() || "assignee = currentUser() ORDER BY updated DESC",
    token: (els.jiraToken?.value || "").trim(),
  };
  persistJira();
}

export async function syncJiraNow() {
  if (!store.jiraState.config?.baseUrl) {
    openJiraSettings();
    if (els.jiraFetchError) {
      els.jiraFetchError.textContent = "Enter your Jira Base URL to sync.";
    }
    return;
  }
  renderSettings();
  await fetchJiraDirect();
}

export async function fetchJiraDirect() {
  saveJiraConfigFromInputs();
  const { baseUrl } = store.jiraState.config;

  if (!baseUrl) {
    if (els.jiraFetchError) els.jiraFetchError.textContent = "Enter your Jira Base URL.";
    return;
  }

  if (els.jiraFetchError) els.jiraFetchError.textContent = "Fetching...";
  if (els.jiraSyncStatus) els.jiraSyncStatus.textContent = "Syncing...";

  try {
    store.jiraState.issues = await searchIssues(store.jiraState.config);
    store.jiraState.lastSyncedAt = new Date().toISOString();
    store.jiraState.syncSource = "Direct API";
    persistJira();
    jiraHooks.syncJiraEpicsToIntents?.();
    renderJira();
    if (els.jiraFetchError) {
      els.jiraFetchError.textContent = `Synced ${store.jiraState.issues.length} issues ✓`;
    }
  } catch (err) {
    if (els.jiraFetchError) {
      els.jiraFetchError.textContent = `Fetch failed (${err.message}). If blocked by CORS, use Import jira.json.`;
    }
    renderJira();
  }
}

export function handleJiraFileImport(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const baseUrl = store.jiraState.config?.baseUrl || "";
      store.jiraState.issues = normalizeJiraPayload(JSON.parse(reader.result), baseUrl);
      store.jiraState.lastSyncedAt = new Date().toISOString();
      store.jiraState.syncSource = file.name;
      persistJira();
      jiraHooks.syncJiraEpicsToIntents?.();
      renderJira();
      if (els.jiraFetchError) {
        els.jiraFetchError.textContent = `Imported ${store.jiraState.issues.length} issues from ${file.name} ✓`;
      }
    } catch (err) {
      if (els.jiraFetchError) els.jiraFetchError.textContent = "Invalid jira.json: " + err.message;
    }
  };
  reader.readAsText(file);
  e.target.value = "";
}

export function openJiraCreateModal(issueType = "Story", opts = {}) {
  const modal = document.getElementById("jira-create-modal");
  if (!modal) return;
  ui.creatingEpicForIntentId = issueType === "Epic" && opts.intentId ? opts.intentId : null;
  const projectKey = (store.jiraState.config?.defaultProject || "").trim().toUpperCase();
  document.getElementById("jira-create-title").textContent = projectKey
    ? `Create ${issueType} (${projectKey})`
    : `Create ${issueType}`;
  document.getElementById("jira-create-type").value = issueType;
  document.getElementById("jira-create-summary").value = "";
  const descEl = document.getElementById("jira-create-desc");
  if (descEl) descEl.innerHTML = "";
  const statusEl = document.getElementById("jira-create-status");
  const hasLiveConfig = Boolean(store.jiraState.config?.baseUrl);
  const targetIntent = ui.creatingEpicForIntentId
    ? store.state.intents.find((i) => i.id === ui.creatingEpicForIntentId)
    : null;
  if (!hasLiveConfig) {
    statusEl.textContent = "Configure Jira Base URL in Settings → Jira Integration first.";
  } else if (!projectKey) {
    statusEl.textContent = "Configure Default Project Key in Settings → Jira Integration first.";
  } else if (targetIntent) {
    statusEl.textContent = `Will link to: ${targetIntent.title}`;
  } else {
    statusEl.textContent = "";
  }
  modal.classList.remove("hidden");
  setJiraCreatePriority("Medium");
  document.getElementById("jira-create-priority-menu")?.classList.add("hidden");
  document.getElementById("jira-create-priority-btn")?.setAttribute("aria-expanded", "false");
  document.getElementById("jira-create-summary").focus();
}

async function submitJiraCreate(e) {
  e.preventDefault();
  const type = document.getElementById("jira-create-type").value;
  const projectKey = (store.jiraState.config?.defaultProject || "").trim().toUpperCase();
  const priority = document.getElementById("jira-create-priority").value;
  const summary = document.getElementById("jira-create-summary").value.trim();
  const descEl = document.getElementById("jira-create-desc");
  const cleanDesc = descEl ? sanitizeTodoHtml(descEl.innerHTML) : "";
  const description = stripHtml(cleanDesc).trim() ? cleanDesc : "";
  const statusEl = document.getElementById("jira-create-status");
  if (!summary) return;

  const cfg = store.jiraState.config || {};
  const baseUrl = (cfg.baseUrl || "").replace(/\/+$/, "");

  if (!baseUrl) {
    statusEl.textContent = "Configure Jira Base URL in Settings → Jira Integration first.";
    return;
  }
  if (!projectKey) {
    statusEl.textContent = "Configure Default Project Key in Settings → Jira Integration first.";
    return;
  }

  statusEl.textContent = "Creating in Jira...";
  try {
    const created = await createIssue(cfg, { projectKey, type, summary, description, priority });
    const key = created.key || `${projectKey}-NEW`;
    store.jiraState.issues.unshift({
      key,
      summary,
      type,
      status: "To Do",
      statusCategory: "todo",
      assignee: "You",
      priority,
      url: getIssueBrowseUrl(baseUrl, key),
    });
    store.jiraState.lastSyncedAt = new Date().toISOString();
    persistJira();
    renderJira();
    if (type === "Epic" && ui.creatingEpicForIntentId) {
      jiraHooks.assignEpicToIntent?.(ui.creatingEpicForIntentId, { key, summary });
      ui.creatingEpicForIntentId = null;
    }
    document.getElementById("jira-create-modal")?.classList.add("hidden");
  } catch (err) {
    statusEl.textContent = `Failed (${err.message}).`;
  }
}

function getKnownEpics() {
  const map = new Map();
  store.jiraState.issues
    .filter((i) => /epic/i.test(i.type || ""))
    .forEach((i) => map.set(i.key, { key: i.key, summary: i.summary, status: i.status || "In Progress" }));
  return Array.from(map.values());
}

function getKnownStories() {
  return store.jiraState.issues
    .filter((i) => !/epic/i.test(i.type || ""))
    .map((i) => ({ key: i.key, summary: i.summary, status: i.status || "To Do", type: i.type || "Story" }));
}

export function openJiraStatusModal(kind = "Epic") {
  const modal = document.getElementById("jira-epic-status-modal");
  const select = document.getElementById("jira-epic-select");
  const statusSelect = document.getElementById("jira-epic-new-status");
  const submitBtn = document.getElementById("btn-submit-jira-epic-status");
  if (!modal || !select || !statusSelect) return;

  const isStory = kind === "Story";
  modal.dataset.statusKind = kind;
  document.getElementById("jira-epic-status-title").textContent = isStory ? "Update Story Status" : "Update Epic Status";
  const targetLabel = document.getElementById("jira-status-target-label");
  if (targetLabel) targetLabel.textContent = isStory ? "Story" : "Epic";

  const items = isStory ? getKnownStories() : getKnownEpics();
  if (!items.length) {
    select.innerHTML = `<option value="">No ${isStory ? "stories" : "epics"} loaded — sync Jira first</option>`;
    if (submitBtn) submitBtn.disabled = true;
  } else {
    select.innerHTML = items
      .map((it) => `<option value="${escapeHtml(it.key)}">${escapeHtml(it.key)} — ${escapeHtml(it.summary)}</option>`)
      .join("");
    if (submitBtn) submitBtn.disabled = false;
  }

  const statusOptions = isStory
    ? ["To Do", "In Progress", "Biz Review", "Blocked", "Done"]
    : ["Backlog", "Refinement", "Ready", "In Progress", "In Review", "Accepted"];
  statusSelect.innerHTML = statusOptions
    .map((st) => `<option value="${st}"${st === "In Progress" ? " selected" : ""}>${st}</option>`)
    .join("");

  document.getElementById("jira-epic-comment").value = "";
  const msgEl = document.getElementById("jira-epic-status-msg");
  const hasLiveConfig = Boolean(store.jiraState.config?.baseUrl);
  msgEl.textContent = hasLiveConfig ? "" : "Configure Jira Base URL in Settings → Jira Integration first.";
  modal.classList.remove("hidden");
  select.focus();
}

async function submitJiraEpicStatus(e) {
  e.preventDefault();
  const key = document.getElementById("jira-epic-select")?.value;
  const newStatus = document.getElementById("jira-epic-new-status")?.value;
  const comment = (document.getElementById("jira-epic-comment")?.value || "").trim();
  const msgEl = document.getElementById("jira-epic-status-msg");
  if (!key || !newStatus) return;

  const statusLower = newStatus.toLowerCase();
  const newCat = statusLower === "accepted" || statusLower.includes("done")
    ? "done"
    : ["backlog", "refinement", "ready", "to do"].includes(statusLower)
      ? "todo"
      : "inprogress";

  const cfg = store.jiraState.config || {};
  const baseUrl = (cfg.baseUrl || "").replace(/\/+$/, "");

  if (!baseUrl) {
    msgEl.textContent = "Configure Jira Base URL in Settings → Jira Integration first.";
    return;
  }

  msgEl.textContent = "Updating in Jira...";
  try {
    await updateIssueStatus(cfg, { key, newStatus, comment });

    const existing = store.jiraState.issues.find((i) => i.key === key);
    if (existing) {
      existing.status = newStatus;
      existing.statusCategory = newCat;
    }
    store.jiraState.lastSyncedAt = new Date().toISOString();
    persistJira();
    renderJira();
    document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
    if (els.jiraSyncStatus) {
      els.jiraSyncStatus.textContent = `Updated ${key} → ${newStatus} ✓`;
    }
  } catch (err) {
    msgEl.textContent = `Failed (${err.message}).`;
  }
}

function renderJiraKeyEl(key) {
  const safeKey = escapeHtml(key || "");
  const href = getIssueBrowseUrl(store.jiraState.config?.baseUrl, key);
  if (href) {
    return `<a class="jira-mini-key" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="Open ${safeKey} in Jira">${safeKey}</a>`;
  }
  return `<span class="jira-mini-key" title="Configure Jira Base URL in Settings to open">${safeKey}</span>`;
}

function epicOverlapsPi(ep, piCode) {
  if (!piCode) return false;
  const piLabel = `PI ${piCode}`;
  const piStart = parseSpanTimestamp(piLabel, false);
  const piEnd = parseSpanTimestamp(piLabel, true);
  const rawStart = (ep.start || "").trim();
  const rawEnd = (ep.end || rawStart).trim();

  if (piStart !== null && piEnd !== null && rawStart) {
    const epStart = parseSpanTimestamp(rawStart, false);
    const epEnd = parseSpanTimestamp(rawEnd, true);
    if (epStart !== null && epEnd !== null) {
      return Math.min(epStart, epEnd) <= piEnd && Math.max(epStart, epEnd) >= piStart;
    }
  }

  return rawStart.includes(piCode) || rawEnd.includes(piCode);
}

export function bucketEpicsByPi(epics, currentPi, nextPi) {
  const currentPiEpics = [];
  const nextPiEpics = [];
  const otherEpics = [];

  for (const ep of epics || []) {
    if (currentPi && epicOverlapsPi(ep, currentPi)) {
      currentPiEpics.push(ep);
    } else if (nextPi && epicOverlapsPi(ep, nextPi)) {
      nextPiEpics.push(ep);
    } else {
      otherEpics.push(ep);
    }
  }

  return { currentPiEpics, nextPiEpics, otherEpics };
}

const JIRA_PRIORITY_RANK = {
  blocker: 10,
  critical: 9,
  major: 8,
  highest: 7,
  high: 6,
  medium: 5,
  low: 4,
  lowest: 3,
  minor: 2,
  trivial: 1,
};

const JIRA_PRIORITY_SVGS = {
  blocker:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<circle cx="8" cy="8" r="6" fill="#FF5630"/>` +
    `<rect x="4.5" y="7.1" width="7" height="1.8" rx="0.9" fill="#FFFFFF"/>` +
    `</svg>`,
  critical:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M8 2.5L13 5.8V13.2L8 10.6L3 13.2V5.8L8 2.5Z" fill="#FF6B4A"/>` +
    `</svg>`,
  major:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4.2 6.5L8 3.2L11.8 6.5M4.2 9.7L8 6.4L11.8 9.7M4.2 12.9L8 9.6L11.8 12.9" fill="none" stroke="#FF6B4A" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  highest:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4.2 7.8L8 4.3L11.8 7.8M4.2 11.7L8 8.2L11.8 11.7" fill="none" stroke="#FF5630" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  high:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4 10L8 6L12 10" fill="none" stroke="#FF5630" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  medium:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M3.8 6.2H12.2M3.8 9.8H12.2" fill="none" stroke="#FFAB00" stroke-width="2" stroke-linecap="round"/>` +
    `</svg>`,
  low:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4 6L8 10L12 6" fill="none" stroke="#2684FF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  lowest:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4.2 4.3L8 7.8L11.8 4.3M4.2 8.2L8 11.7L11.8 8.2" fill="none" stroke="#2684FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  minor:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<path d="M4.2 3.1L8 6.4L11.8 3.1M4.2 6.3L8 9.6L11.8 6.3M4.2 9.5L8 12.8L11.8 9.5" fill="none" stroke="#2684FF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  trivial:
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">` +
    `<circle cx="8" cy="8" r="4.8" fill="none" stroke="#7A869A" stroke-width="1.8"/>` +
    `</svg>`,
};

/**
 * Render an inline Atlassian-style SVG priority icon, or "" if priority is blank/unknown.
 */
export function renderJiraPriorityIcon(priority) {
  const raw = String(priority || "").trim();
  if (!raw) return "";
  const svg = JIRA_PRIORITY_SVGS[raw.toLowerCase()];
  if (!svg) return "";
  const label = `Priority: ${escapeHtml(raw)}`;
  return `<span class="jira-prio-icon" title="${label}" aria-label="${label}">${svg}</span>`;
}

/**
 * Render a Jira status pill using the app's existing status pill styling.
 */
export function renderJiraStatusPill(issue) {
  const status = String(issue?.status || "").trim();
  if (!status) return "";
  let cls = "";
  if (/block|flag|imped/i.test(status)) {
    cls = "is-blocked";
  } else if (issue?.statusCategory === "done") {
    cls = "is-done";
  } else if (issue?.statusCategory === "inprogress") {
    cls = "is-inprogress";
  }
  return `<span class="epic-status-pill${cls ? ` ${cls}` : ""}">${escapeHtml(status)}</span>`;
}

function renderJiraMiniRow(issue) {
  return (
    `<li>` +
    `${renderJiraPriorityIcon(issue.priority)}` +
    `${renderJiraKeyEl(issue.key)}` +
    `<span class="jira-mini-summary">${escapeHtml(issue.summary)}</span>` +
    `${renderJiraStatusPill(issue)}` +
    `</li>`
  );
}

/**
 * Sort comparator for Jira epics: priority descending, then key/ID ascending (numeric).
 */
export function compareEpicsByPriorityAndKey(a, b) {
  const rankA = JIRA_PRIORITY_RANK[String(a?.priority || "").trim().toLowerCase()] || 0;
  const rankB = JIRA_PRIORITY_RANK[String(b?.priority || "").trim().toLowerCase()] || 0;
  if (rankB !== rankA) return rankB - rankA;
  return String(a?.key || "").localeCompare(String(b?.key || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function renderEpicWidget(bodyId, countId, epics, query) {
  const bodyEl = document.getElementById(bodyId);
  const countEl = document.getElementById(countId);
  const filtered = (query
    ? epics.filter((ep) => `${ep.key} ${ep.summary} ${ep.priority} ${ep.status}`.toLowerCase().includes(query))
    : [...epics]
  ).sort(compareEpicsByPriorityAndKey);
  if (countEl) countEl.textContent = filtered.length;
  if (!bodyEl) return;
  if (!filtered.length) {
    bodyEl.innerHTML = `<p class="muted">${query ? "No matching epics." : "No epics loaded."}</p>`;
    return;
  }
  bodyEl.innerHTML = `<ul class="jira-mini-list">` +
    filtered.map(renderJiraMiniRow).join("") +
    `</ul>`;
}

export function renderJiraAdapterBanner() {
  const status = getAdapterStatus();
  const show = status.state !== "ok" && Boolean(status.message);
  for (const id of ["jira-adapter-banner", "jira-settings-adapter-banner"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.toggle("hidden", !show);
    el.textContent = show ? status.message : "";
  }
}

export function renderJira() {
  renderJiraAdapterBanner();
  if (els.jiraSyncStatus) {
    if (store.jiraState.lastSyncedAt) {
      const t = new Date(store.jiraState.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      els.jiraSyncStatus.textContent = `${store.jiraState.syncSource || "Synced"} · ${t}`;
    } else {
      els.jiraSyncStatus.textContent = "Not synced";
    }
  }

  const issues = store.jiraState.issues;
  const stories = issues.filter((i) => !/epic/i.test(i.type));
  const isBizReview = (i) => /biz\s*review|business\s*review/i.test(i.status || "");
  const todoCount = stories.filter((i) => i.statusCategory === "todo" && !isBizReview(i)).length;
  const bizReviewCount = stories.filter((i) => isBizReview(i) && i.statusCategory !== "done").length;
  const progCount = stories.filter((i) => i.statusCategory === "inprogress" && !isBizReview(i)).length;
  const doneCount = stories.filter((i) => i.statusCategory === "done").length;

  const pTodo = document.getElementById("pulse-todo");
  const pInProg = document.getElementById("pulse-inprog");
  const pBizReview = document.getElementById("pulse-biz-review");
  const pDone = document.getElementById("pulse-done");
  if (pTodo) pTodo.textContent = todoCount;
  if (pInProg) pInProg.textContent = progCount;
  if (pBizReview) pBizReview.textContent = bizReviewCount;
  if (pDone) pDone.textContent = doneCount;

  const currentSprint = getCurrentSprint();
  const sprintLabelEl = document.getElementById("jira-sprint-label");
  if (sprintLabelEl) {
    sprintLabelEl.textContent = currentSprint ? `· ${currentSprint.label}` : "";
  }
  const curPiLabelEl = document.getElementById("jira-current-pi-label");
  if (curPiLabelEl) {
    curPiLabelEl.textContent = currentSprint ? `· PI ${currentSprint.pi}` : "";
  }
  const nextPiSprint = currentSprint
    ? store.piCalendar.find((s) => s.startDate > currentSprint.endDate && s.pi !== currentSprint.pi)
    : null;
  const nextPiLabelEl = document.getElementById("jira-next-pi-label");
  if (nextPiLabelEl) {
    nextPiLabelEl.textContent = nextPiSprint ? `· PI ${nextPiSprint.pi}` : "";
  }

  const effectiveEndDate = currentSprint?.endDate || store.jiraState.sprintEndDate || "";
  const daysBadge = document.getElementById("jira-sprint-days");
  if (daysBadge) {
    if (effectiveEndDate) {
      const today = new Date(getLocalDateStr(0) + "T00:00:00");
      const end = new Date(effectiveEndDate + "T00:00:00");
      const diff = Math.round((end - today) / (1000 * 60 * 60 * 24));
      daysBadge.textContent = diff === 1 ? "1 day left" : `${diff} days left`;
    } else {
      daysBadge.textContent = "-- days left";
    }
  }

  const timeMetaEl = document.getElementById("pulse-time-meta");
  const timeFillEl = document.getElementById("pulse-time-fill");
  if (timeMetaEl && timeFillEl) {
    if (currentSprint) {
      const todayDt = new Date(getLocalDateStr(0) + "T00:00:00");
      const startDt = new Date(currentSprint.startDate + "T00:00:00");
      const endDt = new Date(currentSprint.endDate + "T00:00:00");
      const totalDays = Math.max(1, Math.round((endDt - startDt) / (1000 * 60 * 60 * 24)) + 1);
      const elapsedDays = Math.min(totalDays, Math.max(1, Math.round((todayDt - startDt) / (1000 * 60 * 60 * 24)) + 1));
      const timePct = Math.round((elapsedDays / totalDays) * 100);
      const fmtShort = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      timeMetaEl.textContent = `Day ${elapsedDays} of ${totalDays} (${fmtShort(startDt)} → ${fmtShort(endDt)})`;
      timeFillEl.style.width = `${timePct}%`;
    } else {
      timeMetaEl.textContent = "--";
      timeFillEl.style.width = "0%";
    }
  }

  const workMetaEl = document.getElementById("pulse-work-meta");
  const workFillEl = document.getElementById("pulse-work-fill");
  if (workMetaEl && workFillEl) {
    const totalStories = stories.length;
    const workPct = totalStories ? Math.round((doneCount / totalStories) * 100) : 0;
    workMetaEl.textContent = `${doneCount} / ${totalStories} done (${workPct}%)`;
    workFillEl.style.width = `${workPct}%`;
  }

  const jiraQuery = ui.activeView === "jira" ? ui.searchQuery : "";
  const syncedEpics = issues.filter((i) => /epic/i.test(i.type || ""));
  const { currentPiEpics, nextPiEpics, otherEpics } = bucketEpicsByPi(
    syncedEpics,
    currentSprint?.pi || "",
    nextPiSprint?.pi || ""
  );
  renderEpicWidget("jira-widget-current-pi", "jira-current-pi-count", currentPiEpics, jiraQuery);
  renderEpicWidget("jira-widget-next-pi", "jira-next-pi-count", nextPiEpics, jiraQuery);
  renderEpicWidget("jira-widget-other-epics", "jira-other-epics-count", otherEpics, jiraQuery);

  const blocked = issues
    .filter((i) => {
      if (!/block|flag|imped/i.test(i.status)) return false;
      if (!jiraQuery) return true;
      return `${i.key} ${i.summary} ${i.assignee} ${i.priority} ${i.status}`.toLowerCase().includes(jiraQuery);
    })
    .sort(compareEpicsByPriorityAndKey);
  const blockedCountEl = document.getElementById("jira-blocked-count");
  if (blockedCountEl) blockedCountEl.textContent = blocked.length;

  const blockedEl = document.getElementById("jira-widget-blocked");
  if (blockedEl) {
    if (!blocked.length) {
      blockedEl.innerHTML = `<p class="muted">No blocked or flagged tickets.</p>`;
    } else {
      blockedEl.innerHTML = `<ul class="jira-mini-list">` +
        blocked.map(renderJiraMiniRow).join("") +
        `</ul>`;
    }
  }
}

const JIRA_PRIORITY_OPTIONS = [
  "Blocker",
  "Critical",
  "Major",
  "Highest",
  "High",
  "Medium",
  "Low",
  "Lowest",
  "Minor",
  "Trivial",
];

function setJiraCreatePriority(value) {
  const input = document.getElementById("jira-create-priority");
  const btn = document.getElementById("jira-create-priority-btn");
  const menu = document.getElementById("jira-create-priority-menu");
  const chosen = JIRA_PRIORITY_OPTIONS.includes(value) ? value : "Medium";
  if (input) input.value = chosen;
  if (btn) {
    btn.innerHTML =
      `${renderJiraPriorityIcon(chosen)}` +
      `<span class="jira-prio-label">${escapeHtml(chosen)}</span>` +
      `<span class="jira-prio-caret" aria-hidden="true">▾</span>`;
  }
  if (menu) {
    for (const opt of menu.querySelectorAll('[role="option"]')) {
      opt.setAttribute("aria-selected", opt.getAttribute("data-value") === chosen ? "true" : "false");
    }
  }
}

function initJiraPriorityDropdown() {
  const container = document.getElementById("jira-prio-select");
  const btn = document.getElementById("jira-create-priority-btn");
  const menu = document.getElementById("jira-create-priority-menu");
  if (!container || !btn || !menu) return;

  menu.innerHTML = JIRA_PRIORITY_OPTIONS.map((p) =>
    `<li role="option" data-value="${escapeHtml(p)}" tabindex="-1">` +
    `${renderJiraPriorityIcon(p)}` +
    `<span>${escapeHtml(p)}</span>` +
    `</li>`
  ).join("");
  setJiraCreatePriority(document.getElementById("jira-create-priority")?.value || "Medium");

  const closeMenu = () => {
    menu.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !menu.classList.contains("hidden");
    menu.classList.toggle("hidden", isOpen);
    btn.setAttribute("aria-expanded", isOpen ? "false" : "true");
  });

  menu.addEventListener("click", (e) => {
    const opt = e.target.closest('[role="option"]');
    if (!opt) return;
    setJiraCreatePriority(opt.getAttribute("data-value") || "Medium");
    closeMenu();
    btn.focus();
  });

  btn.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const cur = document.getElementById("jira-create-priority")?.value || "Medium";
      const idx = JIRA_PRIORITY_OPTIONS.indexOf(cur);
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const next = JIRA_PRIORITY_OPTIONS[(idx + delta + JIRA_PRIORITY_OPTIONS.length) % JIRA_PRIORITY_OPTIONS.length];
      setJiraCreatePriority(next);
    }
  });

  document.addEventListener("click", (e) => {
    if (!container.contains(e.target)) closeMenu();
  });
}

export function bindJiraEvents() {
  initJiraPriorityDropdown();
  const jiraCreateDesc = document.getElementById("jira-create-desc");
  if (jiraCreateDesc) {
    attachRichTextBehaviors(jiraCreateDesc);
  }
  document.getElementById("btn-jira-create-story")?.addEventListener("click", () => openJiraCreateModal("Story"));
  document.getElementById("btn-jira-create-epic")?.addEventListener("click", () => openJiraCreateModal("Epic"));
  document.getElementById("btn-close-jira-create")?.addEventListener("click", () => {
    document.getElementById("jira-create-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-cancel-jira-create")?.addEventListener("click", () => {
    document.getElementById("jira-create-modal")?.classList.add("hidden");
  });
  document.getElementById("jira-create-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "jira-create-modal") e.target.classList.add("hidden");
  });
  document.getElementById("jira-create-form")?.addEventListener("submit", submitJiraCreate);
  document.getElementById("btn-jira-update-epic")?.addEventListener("click", () => openJiraStatusModal("Epic"));
  document.getElementById("btn-jira-update-story")?.addEventListener("click", () => openJiraStatusModal("Story"));
  document.getElementById("btn-close-jira-epic-status")?.addEventListener("click", () => {
    document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-cancel-jira-epic-status")?.addEventListener("click", () => {
    document.getElementById("jira-epic-status-modal")?.classList.add("hidden");
  });
  document.getElementById("jira-epic-status-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "jira-epic-status-modal") e.target.classList.add("hidden");
  });
  document.getElementById("jira-epic-status-form")?.addEventListener("submit", submitJiraEpicStatus);
  document.getElementById("btn-jira-cmd-export")?.addEventListener("click", () => downloadJson("jira.json", store.jiraState));
  document.getElementById("btn-jira-open-backlog")?.addEventListener("click", () => {
    const base = (store.jiraState.config?.baseUrl || "").replace(/\/+$/, "");
    if (!base) { openJiraSettings(); return; }
    const proj = (store.jiraState.config?.defaultProject || "").trim().toUpperCase();
    const jql = proj ? `project = ${proj} AND statusCategory != Done ORDER BY Rank ASC` : "statusCategory != Done ORDER BY Rank ASC";
    window.open(`${base}/issues/?jql=${encodeURIComponent(jql)}`, "_blank", "noopener,noreferrer");
  });
  document.getElementById("btn-jira-cmd-clear")?.addEventListener("click", () => {
    store.jiraState.issues = [];
    store.jiraState.lastSyncedAt = "";
    store.jiraState.syncSource = "";
    persistJira();
    renderJira();
    if (els.jiraFetchError) els.jiraFetchError.textContent = "Cached issues cleared.";
  });
  [els.jiraBaseUrl, els.jiraDefaultProject, els.jiraJql, els.jiraToken].forEach((el) => {
    el?.addEventListener("change", saveJiraConfigFromInputs);
  });
  document.getElementById("btn-jira-fetch")?.addEventListener("click", fetchJiraDirect);
  document.getElementById("btn-jira-import-file")?.addEventListener("click", () => {
    els.jiraFileInput?.click();
  });
  els.jiraFileInput?.addEventListener("change", handleJiraFileImport);
}
