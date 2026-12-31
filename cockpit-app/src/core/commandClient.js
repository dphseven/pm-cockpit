// @ts-check
/**
 * @fileoverview Single HTTP Command Port v2.0 gateway for `/api/*` requests.
 * Enforces the `bootState === "READY"` hydration lock, serializes mutations per
 * resource key, applies short localhost timeouts (`cache: "no-store"`), and
 * validates inbound/outbound payloads via `contracts.js`.
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - Designed for localhost (<5ms round-trips): no offline queue or retry storms;
 *   network/timeout failures transition immediately to `OFFLINE_READONLY`.
 */

import {
  ContractError,
  validateEnvResponse,
  validateCollectionGetResponse,
  validateNotesIndexResponse,
  validateNoteGetResponse,
  validateCreateItemPayload,
  validatePatchPayload,
  validateCreateNotePayload,
  validatePatchNotePayload,
  validatePromoteIdeaPayload,
  validatePromoteIdeaResponse,
} from "./contracts.js";
import { resolveAssetUrl } from "./env.js";
import { getBootState, setBootState } from "./state.js";

/** @type {Record<string, string>} */
const ITEM_ROUTE_BASES = {
  todos: "api/collection/todos/items",
  problems: "api/collection/problems/items",
  ideas: "api/collection/ideas/items",
  objectives: "api/collection/objectives/items",
  "discovery.entries": "api/collection/discovery/entries",
  "discovery.backlog": "api/collection/discovery/backlog",
  "intent.items": "api/collection/intent/items",
};

const SINGLETON_COLLECTIONS = new Set(["discovery", "intent", "profile", "prefs", "jira", "prompts"]);

/**
 * Error thrown by `commandClient` on HTTP, network, timeout, or hydration-lock failures.
 */
export class CommandError extends Error {
  /**
   * @param {string} message
   * @param {{
   *   status?: number,
   *   code?: string,
   *   currentUpdatedAt?: string,
   *   entity?: string,
   *   entityId?: string,
   *   promotedIntentId?: string,
   * }} [opts]
   */
  constructor(
    message,
    {
      status = 0,
      code = "COMMAND_ERROR",
      currentUpdatedAt = "",
      entity = "",
      entityId = "",
      promotedIntentId = "",
    } = {}
  ) {
    super(message);
    this.name = "CommandError";
    this.status = status;
    this.code = code;
    this.currentUpdatedAt = currentUpdatedAt;
    this.entity = entity;
    this.entityId = entityId;
    this.promotedIntentId = promotedIntentId;
  }
}

/**
 * @param {string} routeKind
 * @returns {string}
 */
function getItemRouteBase(routeKind) {
  const base = ITEM_ROUTE_BASES[routeKind];
  if (!base) {
    throw new ContractError(`Unsupported item routeKind "${routeKind}"`, "commandClient", "routeKind");
  }
  return base;
}

/**
 * Creates a hardened HTTP Command Client instance.
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   resolveUrl?: (relPath: string) => string,
 *   getBootState?: () => "BOOTING" | "READY" | "OFFLINE_READONLY",
 *   setBootState?: (next: "BOOTING" | "READY" | "OFFLINE_READONLY") => void,
 *   timeoutMs?: number,
 *   onSyncStatusChange?: (status: "booting" | "saving" | "saved" | "error" | "offline", detail?: any) => void,
 *   onCommandError?: (err: CommandError) => void,
 * }} [options]
 */
export function createCommandClient(options = {}) {
  const resolveUrl = options.resolveUrl ?? resolveAssetUrl;
  const readBootState = options.getBootState ?? getBootState;
  const writeBootState = options.setBootState ?? setBootState;
  const timeoutMs = options.timeoutMs ?? 4000;

  let onSyncStatusChange = options.onSyncStatusChange ?? (() => {});
  let onCommandError = options.onCommandError ?? (() => {});
  let inFlightMutations = 0;

  /** @type {Map<string, Promise<any>>} */
  const resourceQueues = new Map();

  /**
   * @param {{
   *   onSyncStatusChange?: (status: "booting" | "saving" | "saved" | "error" | "offline", detail?: any) => void,
   *   onCommandError?: (err: CommandError) => void,
   * }} hooks
   */
  function setHooks(hooks) {
    if (hooks.onSyncStatusChange) onSyncStatusChange = hooks.onSyncStatusChange;
    if (hooks.onCommandError) onCommandError = hooks.onCommandError;
  }

  /**
   * @template T
   * @param {string} resourceKey
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function enqueueMutation(resourceKey, fn) {
    const prev = resourceQueues.get(resourceKey) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.catch(() => {});
    resourceQueues.set(resourceKey, tail);
    tail.finally(() => {
      if (resourceQueues.get(resourceKey) === tail) {
        resourceQueues.delete(resourceKey);
      }
    });
    return next;
  }

  /**
   * @param {string} relPath
   * @param {{ method?: string, body?: any, isMutation?: boolean, resourceKey?: string }} [reqOpts]
   * @returns {Promise<any>}
   */
  async function requestJson(relPath, { method = "GET", body = undefined, isMutation = false, resourceKey = "" } = {}) {
    if (isMutation && readBootState() !== "READY") {
      const err = new CommandError(
        `Write blocked while bootState is "${readBootState()}"`,
        { status: 0, code: "OFFLINE_READONLY" }
      );
      onSyncStatusChange("offline", { message: err.message });
      onCommandError(err);
      throw err;
    }

    const activeFetch = options.fetchImpl !== undefined ? options.fetchImpl : globalThis.fetch;
    if (typeof activeFetch !== "function") {
      writeBootState("OFFLINE_READONLY");
      const err = new CommandError("fetch is unavailable", { status: 0, code: "NETWORK_ERROR" });
      onSyncStatusChange("offline", { message: err.message });
      onCommandError(err);
      throw err;
    }

    if (isMutation) {
      inFlightMutations += 1;
      onSyncStatusChange("saving", { resourceKey });
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer =
      controller && timeoutMs > 0
        ? setTimeout(() => controller.abort(new Error("Request timeout")), timeoutMs)
        : null;

    let resp;
    try {
      /** @type {RequestInit} */
      const fetchOpts = {
        method,
        cache: "no-store",
        ...(controller ? { signal: controller.signal } : {}),
        ...(body !== undefined
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      };
      resp = await activeFetch(resolveUrl(relPath), fetchOpts);
    } catch (networkErr) {
      if (timer) clearTimeout(timer);
      if (isMutation) inFlightMutations = Math.max(0, inFlightMutations - 1);
      writeBootState("OFFLINE_READONLY");
      const msg = networkErr instanceof Error ? networkErr.message : String(networkErr);
      const err = new CommandError(`Network error on ${method} ${relPath}: ${msg}`, {
        status: 0,
        code: "NETWORK_ERROR",
      });
      onSyncStatusChange("offline", { message: err.message });
      onCommandError(err);
      throw err;
    }

    if (timer) clearTimeout(timer);

    let parsed;
    try {
      parsed = await resp.json();
    } catch {
      if (isMutation) inFlightMutations = Math.max(0, inFlightMutations - 1);
      const err = new CommandError(`Malformed JSON response from ${method} ${relPath}`, {
        status: resp.status,
        code: "BAD_RESPONSE",
      });
      onSyncStatusChange("error", { status: resp.status, code: err.code, message: err.message });
      onCommandError(err);
      throw err;
    }

    if (!resp.ok) {
      if (isMutation) inFlightMutations = Math.max(0, inFlightMutations - 1);
      const bodyObj = parsed && typeof parsed === "object" ? parsed : {};
      const err = new CommandError(
        typeof bodyObj.error === "string" && bodyObj.error
          ? bodyObj.error
          : `HTTP ${resp.status} on ${method} ${relPath}`,
        {
          status: resp.status,
          code: typeof bodyObj.code === "string" && bodyObj.code ? bodyObj.code : `HTTP_${resp.status}`,
          currentUpdatedAt: typeof bodyObj.currentUpdatedAt === "string" ? bodyObj.currentUpdatedAt : "",
          entity: typeof bodyObj.entity === "string" ? bodyObj.entity : "",
          entityId: typeof bodyObj.id === "string" ? bodyObj.id : "",
          promotedIntentId: typeof bodyObj.promotedIntentId === "string" ? bodyObj.promotedIntentId : "",
        }
      );
      if (!isMutation && readBootState() === "BOOTING") {
        writeBootState("OFFLINE_READONLY");
        onSyncStatusChange("offline", { status: err.status, code: err.code, message: err.message });
      } else {
        onSyncStatusChange("error", {
          status: err.status,
          code: err.code,
          message: err.message,
          currentUpdatedAt: err.currentUpdatedAt,
        });
      }
      onCommandError(err);
      throw err;
    }

    if (isMutation) {
      inFlightMutations = Math.max(0, inFlightMutations - 1);
      if (inFlightMutations === 0 && readBootState() === "READY") {
        onSyncStatusChange("saved", { resourceKey });
      }
    }

    return parsed;
  }

  return {
    setHooks,

    async getEnv() {
      const data = await requestJson("api/env");
      return validateEnvResponse(data);
    },

    /** @param {string} name */
    async getCollection(name) {
      const data = await requestJson(`api/collection/${encodeURIComponent(name)}`);
      return validateCollectionGetResponse(name, data);
    },

    async getNotesIndex() {
      const data = await requestJson("api/notes");
      return validateNotesIndexResponse(data);
    },

    /** @param {string} slug */
    async getNote(slug) {
      const data = await requestJson(`api/notes/${encodeURIComponent(slug)}`);
      return validateNoteGetResponse(data);
    },

    /**
     * @param {"todos"|"problems"|"ideas"|"objectives"|"discovery.entries"|"discovery.backlog"|"intent.items"} routeKind
     * @param {Record<string, any>} payload
     */
    async createItem(routeKind, payload) {
      const base = getItemRouteBase(routeKind);
      const valid = validateCreateItemPayload(routeKind, payload);
      const resourceKey = `${routeKind}:create`;
      return enqueueMutation(resourceKey, () =>
        requestJson(base, { method: "POST", body: valid, isMutation: true, resourceKey })
      );
    },

    /**
     * @param {"todos"|"problems"|"ideas"|"objectives"|"discovery.entries"|"discovery.backlog"|"intent.items"} routeKind
     * @param {string} id
     * @param {Record<string, any>} payload
     */
    async patchItem(routeKind, id, payload) {
      const base = getItemRouteBase(routeKind);
      if (typeof id !== "string" || id.trim() === "") {
        throw new ContractError(`PATCH ${routeKind}: "id" must be a non-empty string`, `PATCH ${routeKind}`, "id");
      }
      const valid = validatePatchPayload(payload, `PATCH ${routeKind}`);
      const resourceKey = `${routeKind}:${id}`;
      return enqueueMutation(resourceKey, () =>
        requestJson(`${base}/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: valid,
          isMutation: true,
          resourceKey,
        })
      );
    },

    /**
     * @param {"todos"|"problems"|"ideas"|"objectives"|"discovery.entries"|"discovery.backlog"|"intent.items"} routeKind
     * @param {string} id
     */
    async deleteItem(routeKind, id) {
      const base = getItemRouteBase(routeKind);
      if (typeof id !== "string" || id.trim() === "") {
        throw new ContractError(`DELETE ${routeKind}: "id" must be a non-empty string`, `DELETE ${routeKind}`, "id");
      }
      const resourceKey = `${routeKind}:${id}`;
      return enqueueMutation(resourceKey, () =>
        requestJson(`${base}/${encodeURIComponent(id)}`, {
          method: "DELETE",
          isMutation: true,
          resourceKey,
        })
      );
    },

    /**
     * @param {"discovery"|"intent"|"profile"|"prefs"|"jira"|"prompts"} name
     * @param {Record<string, any>} payload
     */
    async patchSingleton(name, payload) {
      if (!SINGLETON_COLLECTIONS.has(name)) {
        throw new ContractError(`PATCH singleton: unsupported collection "${name}"`, "PATCH singleton", "name");
      }
      const valid = validatePatchPayload(payload, `PATCH /api/collection/${name}`);
      const resourceKey = `collection:${name}`;
      return enqueueMutation(resourceKey, () =>
        requestJson(`api/collection/${encodeURIComponent(name)}`, {
          method: "PATCH",
          body: valid,
          isMutation: true,
          resourceKey,
        })
      );
    },

    /** @param {Record<string, any>} payload */
    async createNote(payload) {
      const valid = validateCreateNotePayload(payload);
      const resourceKey = `notes:${valid.slug ?? "new"}`;
      return enqueueMutation(resourceKey, () =>
        requestJson("api/notes", { method: "POST", body: valid, isMutation: true, resourceKey })
      );
    },

    /**
     * @param {string} slug
     * @param {Record<string, any>} payload
     */
    async patchNote(slug, payload) {
      if (typeof slug !== "string" || slug.trim() === "") {
        throw new ContractError(`PATCH /api/notes: "slug" must be a non-empty string`, "PATCH /api/notes", "slug");
      }
      const valid = validatePatchNotePayload(payload);
      const resourceKey = `notes:${slug}`;
      return enqueueMutation(resourceKey, () =>
        requestJson(`api/notes/${encodeURIComponent(slug)}`, {
          method: "PATCH",
          body: valid,
          isMutation: true,
          resourceKey,
        })
      );
    },

    /** @param {string} slug */
    async deleteNote(slug) {
      if (typeof slug !== "string" || slug.trim() === "") {
        throw new ContractError(`DELETE /api/notes: "slug" must be a non-empty string`, "DELETE /api/notes", "slug");
      }
      const resourceKey = `notes:${slug}`;
      return enqueueMutation(resourceKey, () =>
        requestJson(`api/notes/${encodeURIComponent(slug)}`, {
          method: "DELETE",
          isMutation: true,
          resourceKey,
        })
      );
    },

    /** @param {Record<string, any>} payload */
    async promoteIdea(payload) {
      const valid = validatePromoteIdeaPayload(payload);
      const resourceKey = "commands:promote-idea";
      const data = await enqueueMutation(resourceKey, () =>
        requestJson("api/commands/promote-idea", {
          method: "POST",
          body: valid,
          isMutation: true,
          resourceKey,
        })
      );
      return validatePromoteIdeaResponse(data);
    },
  };
}

export const commandClient = createCommandClient();
