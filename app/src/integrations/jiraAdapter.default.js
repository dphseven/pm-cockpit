/**
 * @fileoverview Encapsulated Jira integration adapter: single change-point for
 * transport (`ENV.jira` proxy/fetch), auth dialects (`v3-cloud`, `v2-token`, cookie),
 * REST endpoints, and org-specific field/PI mapping.
 *
 * Guidelines & Agent Considerations:
 * - Customize this file (and NOT `planes/jira.js`) when adapting to a user's or
 *   organization's Jira setup (custom required fields, ADF formatting, PI field names,
 *   JQL fields, or auth schemes).
 * - Always return the normalized internal `JiraIssue` shape from `searchIssues()` and
 *   `normalizeJiraPayload()`: `{ key, summary, type, status, statusCategory, assignee,
 *   priority, start, end, url }`.
 * - Keep this module free of DOM access and `planes/*` imports.
 */

function getCoreHelpers() {
  const core = typeof globalThis !== "undefined" && globalThis.CockpitCore;
  return {
    ENV: (core && core.ENV) || (typeof window !== "undefined" && window.CockpitEnv) || {},
    normalizeSpanInput:
      (core && typeof core.normalizeSpanInput === "function" && core.normalizeSpanInput) ||
      ((val) => String(val || "").trim()),
  };
}

/**
 * Encapsulated Jira adapter: single change-point for transport, auth dialects,
 * REST endpoints, and org-specific field/PI mapping.
 */

export async function jiraFetch(url, options = {}, config = {}) {
  const { ENV } = getCoreHelpers();
  if (ENV.jira && typeof ENV.jira.fetch === "function") {
    return ENV.jira.fetch(url, options, config);
  }
  if (ENV.jira && ENV.jira.proxyUrl) {
    const proxyHeaders = Object.assign({}, options.headers || {}, {
      "X-Jira-Target": url,
    });
    return fetch(ENV.jira.proxyUrl, Object.assign({}, options, { headers: proxyHeaders }));
  }
  return fetch(url, options);
}

export function getIssueBrowseUrl(baseUrl, key) {
  const cleanBase = (baseUrl || "").replace(/\/+$/, "");
  return cleanBase && key ? `${cleanBase}/browse/${encodeURIComponent(key)}` : "";
}

export function buildRequestOptions(config = {}, method = "GET", extraHeaders = {}) {
  const { apiMode, email, token } = config;
  const headers = Object.assign({ Accept: "application/json" }, extraHeaders);
  const fetchOpts = { method, headers };

  if (apiMode === "v3-cloud") {
    if (!email || !token) {
      throw new Error("Cloud mode requires Email and API Token.");
    }
    headers.Authorization = "Basic " + btoa(`${email}:${token}`);
  } else if (apiMode === "v2-token") {
    if (!token) {
      throw new Error("Bearer PAT mode requires a token.");
    }
    headers.Authorization = `Bearer ${token}`;
  } else {
    fetchOpts.credentials = "include";
  }

  return fetchOpts;
}

export function extractPiSpanFromJiraItem(item) {
  const { normalizeSpanInput } = getCoreHelpers();
  const f = item?.fields || {};
  const directStart = item?.start ? normalizeSpanInput(String(item.start)) : "";
  const directEnd = item?.end ? normalizeSpanInput(String(item.end), directStart) : "";
  if (directStart || directEnd) {
    return { start: directStart || directEnd, end: directEnd || directStart };
  }
  if (item?.pi) {
    const piNorm = normalizeSpanInput(String(item.pi));
    return { start: piNorm, end: piNorm };
  }
  const candidates = [
    ...(Array.isArray(f.fixVersions) ? f.fixVersions.map((v) => v?.name || "") : []),
    ...(Array.isArray(f.labels) ? f.labels : []),
    ...(Array.isArray(item?.fixVersions) ? item.fixVersions.map((v) => (typeof v === "string" ? v : v?.name || "")) : []),
  ];
  const piMatches = [];
  for (const raw of candidates) {
    const m = String(raw).match(/(?:^|[^0-9])(\d{2}\.\d)(?:$|[^0-9])/);
    if (m) piMatches.push(`PI ${m[1]}`);
  }
  if (piMatches.length > 0) {
    return { start: piMatches[0], end: piMatches[piMatches.length - 1] };
  }
  return { start: "", end: "" };
}

export function normalizeJiraPayload(parsed, baseUrl = "") {
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.issues) ? parsed.issues : null;
  if (!rawList) {
    throw new Error("Expected a Jira REST response ({ issues: [...] }) or an array of issues.");
  }
  const base = (baseUrl || "").replace(/\/+$/, "");

  return rawList.map((item) => {
    const span = extractPiSpanFromJiraItem(item);
    if (item.fields) {
      const f = item.fields;
      const catKey = (f.status?.statusCategory?.key || "").toLowerCase();
      return {
        key: item.key || "",
        summary: f.summary || "",
        type: f.issuetype?.name || "Task",
        status: f.status?.name || "To Do",
        statusCategory: catKey === "indeterminate" ? "inprogress" : catKey === "done" ? "done" : "todo",
        assignee: f.assignee?.displayName || "Unassigned",
        priority: f.priority?.name || "",
        start: span.start,
        end: span.end,
        url: base && item.key ? `${base}/browse/${item.key}` : "",
      };
    }
    const statusLower = String(item.status || "").toLowerCase();
    const cat = item.statusCategory ||
      (statusLower.includes("progress") || statusLower.includes("review") ? "inprogress" :
        statusLower.includes("done") || statusLower.includes("closed") ? "done" : "todo");
    return {
      key: item.key || "",
      summary: item.summary || item.title || "",
      type: item.type || "Task",
      status: item.status || "To Do",
      statusCategory: cat,
      assignee: item.assignee || "Unassigned",
      priority: item.priority || "",
      start: span.start,
      end: span.end,
      url: item.url || (base && item.key ? `${base}/browse/${item.key}` : ""),
    };
  });
}

export async function searchIssues(config) {
  const { baseUrl, apiMode, jql } = config;
  const endpoint = apiMode === "v3-cloud"
    ? `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,status,issuetype,priority,assignee,fixVersions,labels`
    : `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,status,issuetype,priority,assignee,fixVersions,labels`;

  const fetchOpts = buildRequestOptions(config, "GET");
  const res = await jiraFetch(endpoint, fetchOpts, config);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return normalizeJiraPayload(data, baseUrl);
}

export async function createIssue(config, { projectKey, type, summary, description, priority }) {
  const baseUrl = (config.baseUrl || "").replace(/\/+$/, "");
  const endpoint = config.apiMode === "v3-cloud"
    ? `${baseUrl}/rest/api/3/issue`
    : `${baseUrl}/rest/api/2/issue`;

  const fetchOpts = buildRequestOptions(config, "POST", { "Content-Type": "application/json" });
  fetchOpts.body = JSON.stringify({
    fields: {
      project: { key: projectKey },
      summary,
      description,
      issuetype: { name: type },
      priority: { name: priority },
    },
  });

  const res = await jiraFetch(endpoint, fetchOpts, config);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

export async function updateIssueStatus(config, { key, newStatus, comment }) {
  const baseUrl = (config.baseUrl || "").replace(/\/+$/, "");
  const apiPrefix = config.apiMode === "v3-cloud" ? "3" : "2";
  const transUrl = `${baseUrl}/rest/api/${apiPrefix}/issue/${encodeURIComponent(key)}/transitions`;
  const statusLower = newStatus.toLowerCase();

  const getOpts = buildRequestOptions(config, "GET", { "Content-Type": "application/json" });
  const trRes = await jiraFetch(transUrl, getOpts, config);
  if (!trRes.ok) throw new Error(`HTTP ${trRes.status} ${trRes.statusText}`);
  const trData = await trRes.json();
  const match = (trData.transitions || []).find(
    (t) => (t.name || "").toLowerCase() === statusLower || (t.to?.name || "").toLowerCase() === statusLower
  );
  if (!match) {
    throw new Error(`No transition found for "${newStatus}"`);
  }

  const postOpts = buildRequestOptions(config, "POST", { "Content-Type": "application/json" });
  postOpts.body = JSON.stringify({ transition: { id: match.id } });
  const postRes = await jiraFetch(transUrl, postOpts, config);
  if (!postRes.ok) throw new Error(`HTTP ${postRes.status} ${postRes.statusText}`);

  if (comment) {
    const commentUrl = `${baseUrl}/rest/api/${apiPrefix}/issue/${encodeURIComponent(key)}/comment`;
    const commentBody = config.apiMode === "v3-cloud"
      ? { body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }] } }
      : { body: comment };
    const commentOpts = buildRequestOptions(config, "POST", { "Content-Type": "application/json" });
    commentOpts.body = JSON.stringify(commentBody);
    await jiraFetch(commentUrl, commentOpts, config);
  }
}
