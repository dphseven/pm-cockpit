// @ts-check
/**
 * @fileoverview Pure upstream Discovery-to-Intent lineage resolution and chronological
 * sorting utilities. Reads only caller-supplied collections; never imports from
 * `integrations/`, `ui/`, or `planes/`.
 */

/**
 * @typedef {"discovery"|"problem"|"idea"|"intent"} LineageNodeType
 * @typedef {"supports"|"contradicts"|""} LineageRelation
 *
 * @typedef {object} LineageNode
 * @property {LineageNodeType} type
 * @property {string} id
 * @property {string} title
 * @property {boolean} missing
 * @property {string} timestamp
 * @property {number | null} timestampMs
 * @property {string} promotedAt
 * @property {string} status
 * @property {string} subType
 * @property {string} persona
 * @property {LineageRelation} relation
 * @property {string} note
 * @property {string[]} tags
 * @property {boolean} isCurrent
 *
 * @typedef {object} LineageResult
 * @property {string} targetType
 * @property {string} targetId
 * @property {LineageNode[]} nodes
 */

/** @type {Record<LineageNodeType, number>} */
const STAGE_RANK = {
  discovery: 0,
  problem: 1,
  idea: 2,
  intent: 3,
};

/**
 * Parses a YYYY-MM-DD date string or ISO-8601 timestamp into UTC epoch milliseconds.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseTimestampMs(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00.000Z` : trimmed;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {unknown[]} items
 * @returns {Map<string, Record<string, any>>}
 */
function indexById(items) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const item of items) {
    if (item && typeof item === "object" && typeof (/** @type {any} */ (item).id) === "string") {
      const id = /** @type {Record<string, any>} */ (item).id;
      if (id) map.set(id, /** @type {Record<string, any>} */ (item));
    }
  }
  return map;
}

/**
 * @param {{
 *   type: LineageNodeType,
 *   id: string,
 *   title: string,
 *   missing: boolean,
 *   timestamp: string,
 *   promotedAt: string,
 *   status: string,
 *   subType: string,
 *   persona: string,
 *   relation: LineageRelation,
 *   note: string,
 *   tags: string[],
 *   isCurrent: boolean,
 * }} fields
 * @returns {LineageNode}
 */
function createNode(fields) {
  return {
    type: fields.type,
    id: fields.id,
    title: fields.title,
    missing: fields.missing,
    timestamp: fields.timestamp,
    timestampMs: parseTimestampMs(fields.timestamp),
    promotedAt: fields.promotedAt,
    status: fields.status,
    subType: fields.subType,
    persona: fields.persona,
    relation: fields.relation,
    note: fields.note,
    tags: fields.tags,
    isCurrent: fields.isCurrent,
  };
}

/**
 * @param {unknown} tags
 * @returns {string[]}
 */
function cloneTags(tags) {
  return Array.isArray(tags) ? [...tags] : [];
}

/**
 * Strips HTML tags and collapses whitespace for plain-text lineage summaries.
 *
 * @param {unknown} value
 * @returns {string}
 */
function toPlainText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * @param {Record<string, any>} problem
 * @param {boolean} isCurrent
 * @returns {LineageNode}
 */
function buildProblemNode(problem, isCurrent) {
  return createNode({
    type: "problem",
    id: problem.id,
    title: problem.title || "",
    missing: false,
    timestamp: problem.createdAt || "",
    promotedAt: "",
    status: problem.status || "",
    subType: problem.type || "Problem",
    persona: "",
    relation: "",
    note: toPlainText(problem.summary),
    tags: cloneTags(problem.tags),
    isCurrent,
  });
}

/**
 * @param {string} id
 * @param {boolean} isCurrent
 * @returns {LineageNode}
 */
function buildMissingProblemNode(id, isCurrent) {
  return createNode({
    type: "problem",
    id,
    title: `Missing Problem (${id})`,
    missing: true,
    timestamp: "",
    promotedAt: "",
    status: "",
    subType: "Problem",
    persona: "",
    relation: "",
    note: "",
    tags: [],
    isCurrent,
  });
}

/**
 * @param {Record<string, any>} idea
 * @param {boolean} isCurrent
 * @returns {LineageNode}
 */
function buildIdeaNode(idea, isCurrent) {
  const promotedAt = idea.promotedAt || "";
  return createNode({
    type: "idea",
    id: idea.id,
    title: idea.title || "",
    missing: false,
    timestamp: promotedAt || idea.createdAt || "",
    promotedAt,
    status: idea.status || "",
    subType: "",
    persona: "",
    relation: "",
    note: "",
    tags: cloneTags(idea.tags),
    isCurrent,
  });
}

/**
 * @param {string} id
 * @param {boolean} isCurrent
 * @returns {LineageNode}
 */
function buildMissingIdeaNode(id, isCurrent) {
  return createNode({
    type: "idea",
    id,
    title: `Missing Solution (${id})`,
    missing: true,
    timestamp: "",
    promotedAt: "",
    status: "",
    subType: "",
    persona: "",
    relation: "",
    note: "",
    tags: [],
    isCurrent,
  });
}

/**
 * @param {Record<string, any>} intent
 * @returns {LineageNode}
 */
function buildIntentNode(intent) {
  return createNode({
    type: "intent",
    id: intent.id,
    title: intent.title || "",
    missing: false,
    timestamp: intent.createdAt || "",
    promotedAt: "",
    status: intent.status || "",
    subType: "",
    persona: "",
    relation: "",
    note: "",
    tags: [],
    isCurrent: true,
  });
}

/**
 * @param {Record<string, any>[]} resolvedProblems
 * @param {Record<string, any>[]} discoveryEntries
 * @param {Map<string, Record<string, any>>} discoveryById
 * @returns {LineageNode[]}
 */
function resolveDiscoveriesForProblems(resolvedProblems, discoveryEntries, discoveryById) {
  /** @type {Map<string, { node: LineageNode, notes: string[] }>} */
  const merged = new Map();

  /**
   * @param {string} discoveryId
   * @param {LineageRelation} relation
   * @param {string} note
   */
  function addLink(discoveryId, relation, note) {
    const existing = merged.get(discoveryId);
    if (!existing) {
      const entry = discoveryById.get(discoveryId);
      const node = entry
        ? createNode({
            type: "discovery",
            id: entry.id,
            title: entry.title || "",
            missing: false,
            timestamp: entry.date || entry.createdAt || "",
            promotedAt: "",
            status: "",
            subType: entry.type || "",
            persona: entry.persona || "",
            relation,
            note,
            tags: cloneTags(entry.tags),
            isCurrent: false,
          })
        : createNode({
            type: "discovery",
            id: discoveryId,
            title: `Missing Discovery (${discoveryId})`,
            missing: true,
            timestamp: "",
            promotedAt: "",
            status: "",
            subType: "",
            persona: "",
            relation,
            note,
            tags: [],
            isCurrent: false,
          });
      merged.set(discoveryId, { node, notes: note ? [note] : [] });
      return;
    }

    if (relation === "contradicts" || existing.node.relation === "contradicts") {
      existing.node.relation = "contradicts";
    } else if (!existing.node.relation && relation === "supports") {
      existing.node.relation = "supports";
    }

    if (note && !existing.notes.includes(note)) {
      existing.notes.push(note);
      existing.node.note = existing.notes.join(" · ");
    }
  }

  for (const problem of resolvedProblems) {
    if (Array.isArray(problem.linkedDiscovery)) {
      for (const link of problem.linkedDiscovery) {
        if (!link || typeof link.discoveryId !== "string" || !link.discoveryId) continue;
        const relation =
          link.relation === "contradicts"
            ? "contradicts"
            : link.relation === "supports"
              ? "supports"
              : "";
        const note = typeof link.note === "string" ? link.note.trim() : "";
        addLink(link.discoveryId, relation, note);
      }
    }

    for (const entry of discoveryEntries) {
      if (
        entry &&
        typeof entry.id === "string" &&
        entry.id &&
        Array.isArray(entry.linkedProblems) &&
        entry.linkedProblems.includes(problem.id)
      ) {
        addLink(entry.id, "", "");
      }
    }
  }

  return Array.from(merged.values(), (item) => item.node);
}

/**
 * @param {LineageNode} a
 * @param {LineageNode} b
 * @returns {number}
 */
function compareLineageNodes(a, b) {
  const aMissingTs = a.timestampMs === null ? 1 : 0;
  const bMissingTs = b.timestampMs === null ? 1 : 0;
  if (aMissingTs !== bMissingTs) return aMissingTs - bMissingTs;
  const tsDiff = (a.timestampMs ?? 0) - (b.timestampMs ?? 0);
  if (tsDiff !== 0) return tsDiff;
  const stageDiff = STAGE_RANK[a.type] - STAGE_RANK[b.type];
  if (stageDiff !== 0) return stageDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Resolves and chronologically sorts all upstream lineage nodes for a Problem, Idea, or Intent.
 *
 * @param {"problem"|"idea"|"intent"|string} targetType
 * @param {string} targetId
 * @param {{
 *   discoveryEntries?: Record<string, any>[],
 *   problems?: Record<string, any>[],
 *   ideas?: Record<string, any>[],
 *   intents?: Record<string, any>[],
 * }} [collections]
 * @returns {LineageResult}
 */
export function resolveUpstreamLineage(targetType, targetId, collections = {}) {
  const isValidType = targetType === "problem" || targetType === "idea" || targetType === "intent";
  const cleanId = typeof targetId === "string" ? targetId.trim() : "";
  if (!isValidType || !cleanId) {
    return {
      targetType: String(targetType || ""),
      targetId: String(targetId || ""),
      nodes: [],
    };
  }

  const cols = collections || {};
  const discoveryEntries = Array.isArray(cols.discoveryEntries) ? cols.discoveryEntries : [];
  const problems = Array.isArray(cols.problems) ? cols.problems : [];
  const ideas = Array.isArray(cols.ideas) ? cols.ideas : [];
  const intents = Array.isArray(cols.intents) ? cols.intents : [];

  const discoveryById = indexById(discoveryEntries);
  const problemById = indexById(problems);
  const ideaById = indexById(ideas);
  const intentById = indexById(intents);

  /** @type {LineageNode[]} */
  const nodes = [];
  /** @type {Record<string, any>[]} */
  const resolvedProblems = [];

  if (targetType === "problem") {
    const problem = problemById.get(cleanId);
    if (!problem) {
      return { targetType, targetId: cleanId, nodes: [buildMissingProblemNode(cleanId, true)] };
    }
    nodes.push(buildProblemNode(problem, true));
    resolvedProblems.push(problem);
  } else if (targetType === "idea") {
    const idea = ideaById.get(cleanId);
    if (!idea) {
      return { targetType, targetId: cleanId, nodes: [buildMissingIdeaNode(cleanId, true)] };
    }
    nodes.push(buildIdeaNode(idea, true));

    /** @type {Set<string>} */
    const seenProblemIds = new Set();
    if (Array.isArray(idea.problemIds)) {
      for (const pid of idea.problemIds) {
        if (typeof pid !== "string" || !pid || seenProblemIds.has(pid)) continue;
        seenProblemIds.add(pid);
        const prob = problemById.get(pid);
        if (prob) {
          nodes.push(buildProblemNode(prob, false));
          resolvedProblems.push(prob);
        } else {
          nodes.push(buildMissingProblemNode(pid, false));
        }
      }
    }
  } else {
    const intent = intentById.get(cleanId);
    if (!intent) {
      return {
        targetType,
        targetId: cleanId,
        nodes: [
          createNode({
            type: "intent",
            id: cleanId,
            title: `Missing Intent (${cleanId})`,
            missing: true,
            timestamp: "",
            promotedAt: "",
            status: "",
            subType: "",
            persona: "",
            relation: "",
            note: "",
            tags: [],
            isCurrent: true,
          }),
        ],
      };
    }
    nodes.push(buildIntentNode(intent));

    /** @type {Set<string>} */
    const ideaIds = new Set();
    if (typeof intent.sourceIdeaId === "string" && intent.sourceIdeaId) {
      ideaIds.add(intent.sourceIdeaId);
    }
    for (const idea of ideas) {
      if (idea && typeof idea.id === "string" && idea.id && idea.promotedIntentId === intent.id) {
        ideaIds.add(idea.id);
      }
    }

    /** @type {Record<string, any>[]} */
    const resolvedIdeas = [];
    for (const ideaId of ideaIds) {
      const idea = ideaById.get(ideaId);
      if (idea) {
        nodes.push(buildIdeaNode(idea, false));
        resolvedIdeas.push(idea);
      } else {
        nodes.push(buildMissingIdeaNode(ideaId, false));
      }
    }

    /** @type {Set<string>} */
    const problemIds = new Set();
    /** @param {unknown} list */
    const collectProblemIds = (list) => {
      if (!Array.isArray(list)) return;
      for (const pid of list) {
        if (typeof pid === "string" && pid) problemIds.add(pid);
      }
    };
    collectProblemIds(intent.problemIds);
    for (const idea of resolvedIdeas) {
      collectProblemIds(idea.problemIds);
    }
    for (const prob of problems) {
      if (
        prob &&
        typeof prob.id === "string" &&
        prob.id &&
        Array.isArray(prob.linkedIntentIds) &&
        prob.linkedIntentIds.includes(intent.id)
      ) {
        problemIds.add(prob.id);
      }
    }

    for (const pid of problemIds) {
      const prob = problemById.get(pid);
      if (prob) {
        nodes.push(buildProblemNode(prob, false));
        resolvedProblems.push(prob);
      } else {
        nodes.push(buildMissingProblemNode(pid, false));
      }
    }
  }

  nodes.push(...resolveDiscoveriesForProblems(resolvedProblems, discoveryEntries, discoveryById));
  nodes.sort(compareLineageNodes);

  return { targetType, targetId: cleanId, nodes };
}

/**
 * Searches linkable Problems & Opportunities excluding already-linked IDs.
 * @param {Record<string, any>[]} problems
 * @param {string} [query]
 * @param {string[]} [linkedIds]
 * @returns {Record<string, any>[]}
 */
export function searchLinkableProblems(problems, query = "", linkedIds = []) {
  const linked = new Set((linkedIds || []).map((id) => String(id)));
  const q = String(query || "").trim().toLowerCase();
  const list = (Array.isArray(problems) ? problems : []).filter(
    (p) => p && p.id && !linked.has(String(p.id))
  );
  const filtered = q
    ? list.filter((p) => {
        const hay = [p.title, p.type, p.status, ...(p.tags || [])]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
    : list;
  return filtered.slice(0, 8);
}
