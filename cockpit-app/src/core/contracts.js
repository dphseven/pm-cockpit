// @ts-check
/**
 * @fileoverview Runtime schema validators for HTTP Command Port v2.0 inbound responses
 * and outbound command payloads. Fails loudly with `ContractError` on malformed data.
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - Keep schemas aligned with `docs/work/PORT_CONTRACT.md` v2.0.
 */

/**
 * Error thrown when an inbound response or outbound command payload violates the port contract.
 */
export class ContractError extends Error {
  /**
   * @param {string} message
   * @param {string} context
   * @param {string} [field]
   */
  constructor(message, context, field = "") {
    super(message);
    this.name = "ContractError";
    this.code = "CONTRACT_ERROR";
    this.context = context;
    this.field = field;
  }
}

/**
 * @param {unknown} val
 * @returns {val is Record<string, any>}
 */
function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * @param {unknown} val
 * @param {string} context
 * @param {string} field
 * @returns {string}
 */
function assertNonEmptyString(val, context, field) {
  if (typeof val !== "string" || val.trim() === "") {
    throw new ContractError(`${context}: "${field}" must be a non-empty string`, context, field);
  }
  return val;
}

/**
 * @param {unknown} val
 * @param {string} context
 * @param {string} field
 * @returns {string}
 */
function assertString(val, context, field) {
  if (typeof val !== "string") {
    throw new ContractError(`${context}: "${field}" must be a string`, context, field);
  }
  return val;
}

/**
 * @param {Record<string, any>} obj
 * @param {string[]} fields
 * @param {string} context
 */
function assertOptionalStrings(obj, fields, context) {
  for (const field of fields) {
    if (obj[field] !== undefined && typeof obj[field] !== "string") {
      throw new ContractError(`${context}: optional "${field}" must be a string`, context, field);
    }
  }
}

/**
 * @param {unknown} data
 * @returns {Record<string, any>}
 */
export function validateEnvResponse(data) {
  const ctx = "GET /api/env";
  if (!isPlainObject(data)) {
    throw new ContractError(`${ctx}: response must be an object`, ctx);
  }
  assertOptionalStrings(data, ["mode", "envLabel", "assetBasePath", "piCalendarUrl"], ctx);
  if (data.jira !== undefined && data.jira !== null && !isPlainObject(data.jira)) {
    throw new ContractError(`${ctx}: "jira" must be an object or null`, ctx, "jira");
  }
  if (data.capabilities !== undefined && !isPlainObject(data.capabilities)) {
    throw new ContractError(`${ctx}: "capabilities" must be an object`, ctx, "capabilities");
  }
  return data;
}

/**
 * @param {unknown} item
 * @param {string} context
 * @param {"text"|"title"} labelField
 * @param {boolean} [requireDate]
 */
function validateRecordItem(item, context, labelField, requireDate = false) {
  if (!isPlainObject(item)) {
    throw new ContractError(`${context}: item must be an object`, context);
  }
  assertNonEmptyString(item.id, context, "id");
  assertString(item[labelField], context, labelField);
  if (requireDate) {
    assertString(item.date, context, "date");
  }
}

/**
 * @param {string} name
 * @param {unknown} data
 * @returns {any}
 */
export function validateCollectionGetResponse(name, data) {
  const ctx = `GET /api/collection/${name}`;
  switch (name) {
    case "todos": {
      if (!Array.isArray(data)) {
        throw new ContractError(`${ctx}: response must be an array`, ctx);
      }
      for (let i = 0; i < data.length; i++) {
        validateRecordItem(data[i], `${ctx}[${i}]`, "text");
      }
      return data;
    }
    case "problems":
    case "ideas":
    case "objectives": {
      if (!Array.isArray(data)) {
        throw new ContractError(`${ctx}: response must be an array`, ctx);
      }
      for (let i = 0; i < data.length; i++) {
        validateRecordItem(data[i], `${ctx}[${i}]`, "title");
      }
      return data;
    }
    case "discovery": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      if (!Array.isArray(data.entries)) {
        throw new ContractError(`${ctx}: "entries" must be an array`, ctx, "entries");
      }
      if (!Array.isArray(data.backlog)) {
        throw new ContractError(`${ctx}: "backlog" must be an array`, ctx, "backlog");
      }
      for (let i = 0; i < data.entries.length; i++) {
        validateRecordItem(data.entries[i], `${ctx}.entries[${i}]`, "title", true);
      }
      for (let i = 0; i < data.backlog.length; i++) {
        validateRecordItem(data.backlog[i], `${ctx}.backlog[${i}]`, "title");
      }
      return data;
    }
    case "intent": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      if (!Array.isArray(data.intents)) {
        throw new ContractError(`${ctx}: "intents" must be an array`, ctx, "intents");
      }
      for (let i = 0; i < data.intents.length; i++) {
        validateRecordItem(data.intents[i], `${ctx}.intents[${i}]`, "title");
      }
      return data;
    }
    case "profile": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      assertOptionalStrings(data, ["name", "sprintEndDate", "team"], ctx);
      return data;
    }
    case "prefs": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      return data;
    }
    case "prompts": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      if (data.templates !== undefined && !isPlainObject(data.templates)) {
        throw new ContractError(`${ctx}: "templates" must be an object`, ctx, "templates");
      }
      return data;
    }
    case "jira": {
      if (!isPlainObject(data)) {
        throw new ContractError(`${ctx}: response must be an object`, ctx);
      }
      if (data.config !== undefined && !isPlainObject(data.config)) {
        throw new ContractError(`${ctx}: "config" must be an object`, ctx, "config");
      }
      if (data.issues !== undefined && !Array.isArray(data.issues)) {
        throw new ContractError(`${ctx}: "issues" must be an array`, ctx, "issues");
      }
      assertOptionalStrings(data, ["lastSyncedAt", "syncSource"], ctx);
      return data;
    }
    default:
      throw new ContractError(`${ctx}: unknown collection "${name}"`, ctx, "name");
  }
}

/**
 * @param {unknown} data
 * @returns {Array<{ slug: string, title: string, updatedAt: string }>}
 */
export function validateNotesIndexResponse(data) {
  const ctx = "GET /api/notes";
  if (!Array.isArray(data)) {
    throw new ContractError(`${ctx}: response must be an array`, ctx);
  }
  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    if (!isPlainObject(item)) {
      throw new ContractError(`${ctx}[${i}]: item must be an object`, ctx);
    }
    assertNonEmptyString(item.slug, `${ctx}[${i}]`, "slug");
    assertString(item.title, `${ctx}[${i}]`, "title");
    assertString(item.updatedAt, `${ctx}[${i}]`, "updatedAt");
  }
  return data;
}

/**
 * @param {unknown} data
 * @returns {{ slug: string, title: string, content: string, updatedAt: string }}
 */
export function validateNoteGetResponse(data) {
  const ctx = "GET /api/notes/<slug>";
  if (!isPlainObject(data)) {
    throw new ContractError(`${ctx}: response must be an object`, ctx);
  }
  assertNonEmptyString(data.slug, ctx, "slug");
  assertString(data.title, ctx, "title");
  assertString(data.content, ctx, "content");
  assertString(data.updatedAt, ctx, "updatedAt");
  return /** @type {{ slug: string, title: string, content: string, updatedAt: string }} */ (data);
}

/**
 * @param {"todos"|"problems"|"ideas"|"objectives"|"discovery.entries"|"discovery.backlog"|"intent.items"} routeKind
 * @param {unknown} payload
 * @returns {Record<string, any>}
 */
export function validateCreateItemPayload(routeKind, payload) {
  const ctx = `POST ${routeKind}`;
  if (!isPlainObject(payload)) {
    throw new ContractError(`${ctx}: payload must be an object`, ctx);
  }
  if (payload.id !== undefined) {
    assertNonEmptyString(payload.id, ctx, "id");
  }
  if (routeKind === "todos") {
    assertNonEmptyString(payload.text, ctx, "text");
  } else if (
    routeKind === "problems" ||
    routeKind === "ideas" ||
    routeKind === "objectives" ||
    routeKind === "discovery.backlog" ||
    routeKind === "intent.items"
  ) {
    assertNonEmptyString(payload.title, ctx, "title");
  } else if (routeKind === "discovery.entries") {
    assertNonEmptyString(payload.title, ctx, "title");
    assertNonEmptyString(payload.date, ctx, "date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
      throw new ContractError(`${ctx}: "date" must be YYYY-MM-DD`, ctx, "date");
    }
  } else {
    throw new ContractError(`${ctx}: unsupported routeKind "${routeKind}"`, ctx, "routeKind");
  }
  return payload;
}

/**
 * @param {unknown} payload
 * @param {string} [context]
 * @returns {Record<string, any>}
 */
export function validatePatchPayload(payload, context = "PATCH") {
  if (!isPlainObject(payload)) {
    throw new ContractError(`${context}: payload must be an object`, context);
  }
  if (typeof payload.expectedUpdatedAt !== "string") {
    throw new ContractError(
      `${context}: "expectedUpdatedAt" must be a string (use "" for legacy un-timestamped records)`,
      context,
      "expectedUpdatedAt"
    );
  }
  const updateKeys = Object.keys(payload).filter((k) => k !== "expectedUpdatedAt");
  if (updateKeys.length === 0) {
    throw new ContractError(`${context}: payload must include at least one field to update`, context);
  }
  return payload;
}

/**
 * @param {unknown} payload
 * @returns {Record<string, any>}
 */
export function validateCreateNotePayload(payload) {
  const ctx = "POST /api/notes";
  if (!isPlainObject(payload)) {
    throw new ContractError(`${ctx}: payload must be an object`, ctx);
  }
  if (payload.slug !== undefined) {
    assertNonEmptyString(payload.slug, ctx, "slug");
    if (!/^[a-zA-Z0-9._-]+$/.test(payload.slug)) {
      throw new ContractError(`${ctx}: "slug" contains invalid characters`, ctx, "slug");
    }
  }
  if (payload.title !== undefined) {
    assertString(payload.title, ctx, "title");
  }
  assertString(payload.content, ctx, "content");
  return payload;
}

/**
 * @param {unknown} payload
 * @returns {Record<string, any>}
 */
export function validatePatchNotePayload(payload) {
  const ctx = "PATCH /api/notes/<slug>";
  validatePatchPayload(payload, ctx);
  const p = /** @type {Record<string, any>} */ (payload);
  const hasTitle = p.title !== undefined;
  const hasContent = p.content !== undefined;
  if (!hasTitle && !hasContent) {
    throw new ContractError(`${ctx}: must include "title" or "content"`, ctx);
  }
  if (hasTitle) {
    assertString(p.title, ctx, "title");
  }
  if (hasContent) {
    assertString(p.content, ctx, "content");
    if (p.content.trim() === "" && p.forceEmpty !== true) {
      throw new ContractError(
        `${ctx}: blank note content is rejected unless forceEmpty: true`,
        ctx,
        "content"
      );
    }
  }
  return p;
}

/**
 * Validates the outbound payload for `POST /api/commands/promote-idea`.
 *
 * @param {unknown} payload
 * @returns {Record<string, any>}
 */
export function validatePromoteIdeaPayload(payload) {
  const ctx = "POST /api/commands/promote-idea";
  if (!isPlainObject(payload)) {
    throw new ContractError(`${ctx}: payload must be an object`, ctx);
  }
  assertNonEmptyString(payload.ideaId, ctx, "ideaId");
  assertString(payload.expectedIdeaUpdatedAt, ctx, "expectedIdeaUpdatedAt");
  if (!isPlainObject(payload.expectedProblemUpdatedAt)) {
    throw new ContractError(`${ctx}: "expectedProblemUpdatedAt" must be an object`, ctx, "expectedProblemUpdatedAt");
  }
  for (const [problemId, expectedUpdatedAt] of Object.entries(payload.expectedProblemUpdatedAt)) {
    assertString(expectedUpdatedAt, ctx, `expectedProblemUpdatedAt.${problemId}`);
  }
  if (payload.intent !== undefined) {
    if (!isPlainObject(payload.intent)) {
      throw new ContractError(`${ctx}: optional "intent" must be an object`, ctx, "intent");
    }
    if (payload.intent.id !== undefined) {
      assertNonEmptyString(payload.intent.id, ctx, "intent.id");
    }
    if (payload.intent.title !== undefined) {
      assertString(payload.intent.title, ctx, "intent.title");
    }
  }
  return payload;
}

/**
 * Validates the `201 Created` response from `POST /api/commands/promote-idea`.
 *
 * @param {unknown} data
 * @returns {{
 *   intent: Record<string, any>,
 *   idea: Record<string, any>,
 *   updatedProblems: Array<Record<string, any>>,
 *   missingProblemIds: string[],
 * }}
 */
export function validatePromoteIdeaResponse(data) {
  const ctx = "POST /api/commands/promote-idea response";
  if (!isPlainObject(data)) {
    throw new ContractError(`${ctx}: response must be an object`, ctx);
  }
  if (!isPlainObject(data.intent)) {
    throw new ContractError(`${ctx}: "intent" must be an object`, ctx, "intent");
  }
  assertNonEmptyString(data.intent.id, `${ctx}.intent`, "id");
  assertString(data.intent.title, `${ctx}.intent`, "title");

  if (!isPlainObject(data.idea)) {
    throw new ContractError(`${ctx}: "idea" must be an object`, ctx, "idea");
  }
  assertNonEmptyString(data.idea.id, `${ctx}.idea`, "id");
  assertString(data.idea.title, `${ctx}.idea`, "title");
  if (data.idea.status !== "Promoted") {
    throw new ContractError(`${ctx}.idea: "status" must be "Promoted"`, `${ctx}.idea`, "status");
  }
  assertNonEmptyString(data.idea.promotedIntentId, `${ctx}.idea`, "promotedIntentId");
  assertString(data.idea.promotedAt, `${ctx}.idea`, "promotedAt");

  if (!Array.isArray(data.updatedProblems)) {
    throw new ContractError(`${ctx}: "updatedProblems" must be an array`, ctx, "updatedProblems");
  }
  for (let i = 0; i < data.updatedProblems.length; i++) {
    validateRecordItem(data.updatedProblems[i], `${ctx}.updatedProblems[${i}]`, "title");
  }

  if (!Array.isArray(data.missingProblemIds)) {
    throw new ContractError(`${ctx}: "missingProblemIds" must be an array`, ctx, "missingProblemIds");
  }
  for (let i = 0; i < data.missingProblemIds.length; i++) {
    assertString(data.missingProblemIds[i], ctx, `missingProblemIds[${i}]`);
  }

  return /** @type {any} */ (data);
}
