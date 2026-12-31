// @ts-check
/**
 * @fileoverview Built-in LLM prompt definitions, override resolution, and
 * lightweight `{{placeholder}}` rendering for PM Cockpit's Gemini workflows.
 *
 * Guidelines & Agent Considerations:
 * - Pure core module: no DOM, network, or plane/UI imports.
 * - Built-in defaults live here; user overrides are persisted in the `prompts`
 *   singleton collection (`/api/collection/prompts`).
 */

/**
 * @typedef {Object} PromptPlaceholder
 * @property {string} key
 * @property {string} description
 */

/**
 * @typedef {Object} PromptDefinition
 * @property {string} id
 * @property {string} title
 * @property {string} body
 * @property {readonly PromptPlaceholder[]} placeholders
 */

/**
 * @typedef {Object} PromptOverride
 * @property {string} [title]
 * @property {string} [body]
 */

/**
 * @typedef {Record<string, PromptOverride | undefined>} PromptOverridesMap
 */

/** @type {readonly PromptDefinition[]} */
export const DEFAULT_PROMPTS = Object.freeze([
  Object.freeze({
    id: "discovery-stream",
    title: "Discovery Stream Synthesis",
    placeholders: Object.freeze([
      Object.freeze({ key: "filters", description: "Active view filters summary" }),
      Object.freeze({ key: "count", description: "Number of visible discovery entries" }),
      Object.freeze({ key: "items", description: "Formatted list of visible discovery entries" }),
    ]),
    body: [
      "You are my Product Discovery synthesis partner.",
      "Active View Filters: {{filters}}",
      "Visible Insights ({{count}}):",
      "",
      "{{items}}",
      "",
      "Please synthesize these findings into:",
      "1. Top recurring customer pain points & patterns",
      "2. Evidence strength & notable contradictions",
      "3. Recommended next discovery questions or experiments",
    ].join("\n"),
  }),
  Object.freeze({
    id: "discovery-entry",
    title: "Analyze Discovery Notes",
    placeholders: Object.freeze([
      Object.freeze({ key: "title", description: "Discovery entry title" }),
      Object.freeze({ key: "meta", description: "Date, persona, and entry type line" }),
      Object.freeze({ key: "linkedProblems", description: "Linked problems/opportunities" }),
      Object.freeze({ key: "tags", description: "Entry tags" }),
      Object.freeze({ key: "summary", description: "Key takeaways" }),
      Object.freeze({ key: "rawNotes", description: "Raw discovery notes" }),
    ]),
    body: [
      "You are my Product Discovery synthesis partner. Analyze this discovery record and identify:",
      "1. A concise Key Takeaways summary of the discovery session.",
      "2. Any core underlying problems raised by the interviewee.",
      "3. Any distinct, separate opportunities (unmet desires, aspirations, or untapped upsides) raised by the interviewee.",
      "",
      "Rules:",
      "- Do NOT generate an opportunity that mirrors or inverts a problem.",
      "- Do NOT reuse the same evidence quote in both `problems` and `opportunities`.",
      '- Do NOT propose solutions or features (e.g. "redesign X", "add Y", "pre-schedule Z"). Stay strictly in the problem space.',
      "- Leave `opportunities` as `[]` unless the interviewee explicitly raised a separate desired outcome not already captured in `problems`.",
      "",
      "Return the response ENTIRELY as minified JSON inside a single ```json codeblock, with no commentary and no extra text outside the codeblock. Use this exact schema (if any distinct opportunity exists, use the same `{title, summary, tags, evidence}` object shape inside `opportunities`):",
      '{"summary":"string","problems":[{"title":"string","summary":"string","tags":["string"],"evidence":"string"}],"opportunities":[]}',
      "",
      "Title: {{title}}",
      "{{meta}}",
      "Linked Problems/Opportunities: {{linkedProblems}}",
      "Tags: {{tags}}",
      "",
      "Key Takeaways:",
      "{{summary}}",
      "",
      "Raw Notes:",
      "{{rawNotes}}",
    ].join("\n"),
  }),
  Object.freeze({
    id: "opportunities",
    title: "Problems & Opportunities Synthesis",
    placeholders: Object.freeze([
      Object.freeze({ key: "filters", description: "Active view filters summary" }),
      Object.freeze({ key: "count", description: "Number of visible problems & opportunities" }),
      Object.freeze({ key: "items", description: "Formatted list of visible items & evidence" }),
    ]),
    body: [
      "You are my Product Discovery synthesis partner. Analyze these visible Problems & Opportunities in aggregate:",
      "1. **Themes & Clusters**: Group related items into clear overarching themes.",
      "2. **Duplicates & Overlaps**: Identify overlapping or duplicate Problems/Opportunities that should be consolidated, and suggest a canonical title and summary for each group (preserving all item IDs).",
      "3. **Top Priorities by Evidence**: Highlight the highest-signal problems and opportunities based on supporting discovery evidence and frequency.",
      "4. **Gaps & Contradictions**: Note any conflicting evidence, weakly supported items, or missing discovery questions.",
      "",
      "Active View Filters: {{filters}}",
      "Visible Problems & Opportunities ({{count}}):",
      "",
      "{{items}}",
    ].join("\n"),
  }),
  Object.freeze({
    id: "ideas",
    title: "Proposed Solutions Evaluation",
    placeholders: Object.freeze([
      Object.freeze({ key: "filters", description: "Active view filters summary" }),
      Object.freeze({ key: "ideasCount", description: "Number of visible solutions" }),
      Object.freeze({ key: "ideas", description: "Formatted list of proposed solutions" }),
      Object.freeze({ key: "problemsCount", description: "Number of linked problems & opportunities" }),
      Object.freeze({ key: "problems", description: "Formatted list of linked problems & evidence" }),
    ]),
    body: [
      "You are my Product Strategy & Discovery partner.",
      "Active View Filters: {{filters}}",
      "",
      "## Proposed Solutions ({{ideasCount}})",
      "{{ideas}}",
      "",
      "## Linked Problems & Opportunities ({{problemsCount}})",
      "{{problems}}",
      "",
      "Please analyze these proposed solutions against the linked problem(s) and discovery evidence:",
      "1. Evaluate problem–solution fit and compare which solution(s) best address the root cause",
      "2. Identify key assumptions, risks, and open questions to validate",
      "3. Recommend an MVP slice or next concrete steps to move the strongest solution forward",
    ].join("\n"),
  }),
]);

/**
 * Look up a built-in prompt definition by id.
 * @param {string} id
 * @returns {PromptDefinition | null}
 */
export function getDefaultPrompt(id) {
  return DEFAULT_PROMPTS.find((p) => p.id === id) || null;
}

/**
 * Return the effective prompt (title + body) for an id, merging any user override.
 * @param {string} id
 * @param {PromptOverridesMap | null | undefined} overrides
 * @returns {PromptDefinition}
 */
export function resolvePromptTemplate(id, overrides) {
  const def = getDefaultPrompt(id);
  if (!def) {
    throw new Error(`Unknown prompt id: ${id}`);
  }
  const ov = overrides && typeof overrides === "object" ? overrides[id] : undefined;
  const title = ov && typeof ov.title === "string" && ov.title.trim() ? ov.title.trim() : def.title;
  const body = ov && typeof ov.body === "string" ? ov.body : def.body;
  return {
    id: def.id,
    title,
    body,
    placeholders: def.placeholders,
  };
}

/**
 * Check whether the user has overridden a prompt's title or body from its default.
 * @param {string} id
 * @param {PromptOverridesMap | null | undefined} overrides
 * @returns {boolean}
 */
export function isPromptCustomized(id, overrides) {
  const def = getDefaultPrompt(id);
  if (!def || !overrides || typeof overrides !== "object") return false;
  const ov = overrides[id];
  if (!ov || typeof ov !== "object") return false;
  const titleChanged = typeof ov.title === "string" && ov.title.trim() !== "" && ov.title.trim() !== def.title;
  const bodyChanged = typeof ov.body === "string" && ov.body !== def.body;
  return titleChanged || bodyChanged;
}

/**
 * Replace `{{key}}` tokens in a prompt template with provided values.
 * Unknown placeholders are left intact so users can spot typos.
 * @param {string} template
 * @param {Record<string, unknown>} vars
 * @returns {string}
 */
export function renderPromptTemplate(template, vars) {
  return String(template).replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      const value = vars[key];
      return value === null || value === undefined ? "" : String(value);
    }
    return match;
  });
}
