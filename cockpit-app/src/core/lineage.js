// @ts-check
/**
 * @fileoverview Pure upstream Objectives-to-Intent lineage indexing, structural
 * provenance chains, and risk-first grouped evidence helpers. Reads only
 * caller-supplied collections; never imports from `integrations/`, `ui/`, or `planes/`.
 */

/**
 * @typedef {"objective"|"discovery"|"problem"|"idea"|"intent"} LineageNodeType
 * @typedef {"objective"|"problem"|"idea"|"intent"} LineageTargetType
 * @typedef {"supports"|"contradicts"|""} LineageRelation
 *
 * @typedef {object} ProvenanceNode
 * @property {LineageTargetType} type
 * @property {string} id
 * @property {string} title
 * @property {string} subType
 * @property {string} status
 * @property {boolean} missing
 * @property {boolean} isCurrent
 *
 * @typedef {object} ProvenanceResult
 * @property {string} targetType
 * @property {string} targetId
 * @property {ProvenanceNode[]} nodes
 *
 * @typedef {object} EvidenceVia
 * @property {"problem"} type
 * @property {string} id
 * @property {string} title
 * @property {string} subType
 *
 * @typedef {object} EvidenceItem
 * @property {string} id
 * @property {string} title
 * @property {string} subType
 * @property {string} persona
 * @property {string} timestamp
 * @property {number | null} timestampMs
 * @property {LineageRelation} relation
 * @property {string} note
 * @property {boolean} missing
 * @property {EvidenceVia[]} via
 *
 * @typedef {object} EvidenceCounts
 * @property {number} contradicts
 * @property {number} supports
 * @property {number} context
 * @property {number} total
 *
 * @typedef {object} EvidenceGroupsResult
 * @property {EvidenceItem[]} contradicts
 * @property {EvidenceItem[]} supports
 * @property {EvidenceItem[]} context
 * @property {EvidenceCounts} counts
 *
 * @typedef {object} DirectDiscoveryLink
 * @property {string} discoveryId
 * @property {LineageRelation} relation
 * @property {string} note
 *
 * @typedef {object} LineageIndex
 * @property {Map<string, Record<string, any>>} objectivesById
 * @property {Map<string, Record<string, any>>} problemsById
 * @property {Map<string, Record<string, any>>} discoveryById
 * @property {Map<string, Record<string, any>>} ideasById
 * @property {Map<string, Record<string, any>>} intentsById
 * @property {Map<string, string[]>} objectiveIdsByProblemId
 * @property {Map<string, string[]>} objectiveIdsByIntentId
 * @property {Map<string, string[]>} problemIdsByObjectiveId
 * @property {Map<string, string[]>} intentIdsByObjectiveId
 * @property {Map<string, string[]>} ideaIdsByProblemId
 * @property {Map<string, string[]>} intentIdsByIdeaId
 * @property {Map<string, string[]>} ideaIdsByIntentId
 * @property {Map<string, string[]>} problemIdsByIntentId
 * @property {Map<string, DirectDiscoveryLink[]>} directDiscoveryByProblemId
 */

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
 * @param {Map<string, string[]>} map
 * @param {string} key
 * @param {string} value
 */
function pushUnique(map, key, value) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  if (!list.includes(value)) list.push(value);
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function cleanStringArray(value) {
  if (!Array.isArray(value)) return [];
  /** @type {string[]} */
  const out = [];
  for (const item of value) {
    if (typeof item === "string" && item && !out.includes(item)) {
      out.push(item);
    }
  }
  return out;
}

/**
 * @param {LineageRelation} existing
 * @param {LineageRelation} incoming
 * @returns {LineageRelation}
 */
function mergeRelation(existing, incoming) {
  if (existing === "contradicts" || incoming === "contradicts") return "contradicts";
  if (existing === "supports" || incoming === "supports") return "supports";
  return "";
}

/**
 * @param {unknown} value
 * @returns {LineageRelation}
 */
function normalizeRelation(value) {
  if (value === "contradicts") return "contradicts";
  if (value === "supports") return "supports";
  return "";
}

/**
 * @param {string[]} target
 * @param {string} note
 */
function pushNote(target, note) {
  if (note && !target.includes(note)) target.push(note);
}

/**
 * Builds an immutable lookup index across Objectives, Problems/Opportunities,
 * Discovery entries, Ideas (Solutions), and Intents.
 *
 * @param {{
 *   objectives?: Record<string, any>[],
 *   problems?: Record<string, any>[],
 *   discovery?: Record<string, any>[],
 *   discoveryEntries?: Record<string, any>[],
 *   ideas?: Record<string, any>[],
 *   intents?: Record<string, any>[],
 * }} [collections]
 * @returns {LineageIndex}
 */
export function buildLineageIndex(collections = {}) {
  const cols = collections || {};
  const objectives = Array.isArray(cols.objectives) ? cols.objectives : [];
  const problems = Array.isArray(cols.problems) ? cols.problems : [];
  const rawDiscovery = Array.isArray(cols.discovery)
    ? cols.discovery
    : Array.isArray(cols.discoveryEntries)
      ? cols.discoveryEntries
      : [];
  const ideas = Array.isArray(cols.ideas) ? cols.ideas : [];
  const intents = Array.isArray(cols.intents) ? cols.intents : [];

  const objectivesById = indexById(objectives);
  const problemsById = indexById(problems);
  const discoveryById = indexById(rawDiscovery);
  const ideasById = indexById(ideas);
  const intentsById = indexById(intents);

  /** @type {Map<string, string[]>} */
  const objectiveIdsByProblemId = new Map();
  /** @type {Map<string, string[]>} */
  const objectiveIdsByIntentId = new Map();
  /** @type {Map<string, string[]>} */
  const problemIdsByObjectiveId = new Map();
  /** @type {Map<string, string[]>} */
  const intentIdsByObjectiveId = new Map();
  /** @type {Map<string, string[]>} */
  const ideaIdsByProblemId = new Map();
  /** @type {Map<string, string[]>} */
  const intentIdsByIdeaId = new Map();
  /** @type {Map<string, string[]>} */
  const ideaIdsByIntentId = new Map();
  /** @type {Map<string, string[]>} */
  const problemIdsByIntentId = new Map();
  /** @type {Map<string, DirectDiscoveryLink[]>} */
  const directDiscoveryByProblemId = new Map();

  for (const [objId, obj] of objectivesById) {
    for (const pid of cleanStringArray(obj.linkedProblemIds)) {
      pushUnique(problemIdsByObjectiveId, objId, pid);
      pushUnique(objectiveIdsByProblemId, pid, objId);
    }
    for (const iid of cleanStringArray(obj.linkedIntentIds)) {
      pushUnique(intentIdsByObjectiveId, objId, iid);
      pushUnique(objectiveIdsByIntentId, iid, objId);
    }
  }

  for (const [ideaId, idea] of ideasById) {
    for (const pid of cleanStringArray(idea.problemIds)) {
      pushUnique(ideaIdsByProblemId, pid, ideaId);
    }
    if (typeof idea.promotedIntentId === "string" && idea.promotedIntentId) {
      pushUnique(intentIdsByIdeaId, ideaId, idea.promotedIntentId);
      pushUnique(ideaIdsByIntentId, idea.promotedIntentId, ideaId);
    }
  }

  for (const [intentId, intent] of intentsById) {
    if (typeof intent.sourceIdeaId === "string" && intent.sourceIdeaId) {
      pushUnique(ideaIdsByIntentId, intentId, intent.sourceIdeaId);
      pushUnique(intentIdsByIdeaId, intent.sourceIdeaId, intentId);
    }
    for (const pid of cleanStringArray(intent.problemIds)) {
      pushUnique(problemIdsByIntentId, intentId, pid);
    }
  }

  for (const [probId, prob] of problemsById) {
    for (const iid of cleanStringArray(prob.linkedIntentIds)) {
      pushUnique(problemIdsByIntentId, iid, probId);
    }
  }

  for (const [intentId, linkedIdeaIds] of ideaIdsByIntentId) {
    for (const ideaId of linkedIdeaIds) {
      const idea = ideasById.get(ideaId);
      if (!idea) continue;
      for (const pid of cleanStringArray(idea.problemIds)) {
        pushUnique(problemIdsByIntentId, intentId, pid);
      }
    }
  }

  /** @type {Map<string, Map<string, { relation: LineageRelation, notes: string[] }>>} */
  const discAccByProblem = new Map();

  /**
   * @param {string} problemId
   * @param {string} discoveryId
   * @param {LineageRelation} relation
   * @param {string} note
   */
  const recordDiscoveryLink = (problemId, discoveryId, relation, note) => {
    let byDisc = discAccByProblem.get(problemId);
    if (!byDisc) {
      byDisc = new Map();
      discAccByProblem.set(problemId, byDisc);
    }
    const existing = byDisc.get(discoveryId);
    if (!existing) {
      byDisc.set(discoveryId, { relation, notes: note ? [note] : [] });
      return;
    }
    existing.relation = mergeRelation(existing.relation, relation);
    pushNote(existing.notes, note);
  };

  for (const [probId, prob] of problemsById) {
    if (Array.isArray(prob.linkedDiscovery)) {
      for (const link of prob.linkedDiscovery) {
        if (!link || typeof link.discoveryId !== "string" || !link.discoveryId) continue;
        const relation = normalizeRelation(link.relation);
        const note = typeof link.note === "string" ? link.note.trim() : "";
        recordDiscoveryLink(probId, link.discoveryId, relation, note);
      }
    }
  }

  for (const [discId, disc] of discoveryById) {
    for (const probId of cleanStringArray(disc.linkedProblems)) {
      recordDiscoveryLink(probId, discId, "", "");
    }
  }

  for (const [probId, byDisc] of discAccByProblem) {
    /** @type {DirectDiscoveryLink[]} */
    const links = [];
    for (const [discoveryId, acc] of byDisc) {
      links.push({ discoveryId, relation: acc.relation, note: acc.notes.join(" · ") });
    }
    directDiscoveryByProblemId.set(probId, links);
  }

  return {
    objectivesById,
    problemsById,
    discoveryById,
    ideasById,
    intentsById,
    objectiveIdsByProblemId,
    objectiveIdsByIntentId,
    problemIdsByObjectiveId,
    intentIdsByObjectiveId,
    ideaIdsByProblemId,
    intentIdsByIdeaId,
    ideaIdsByIntentId,
    problemIdsByIntentId,
    directDiscoveryByProblemId,
  };
}

/**
 * @param {LineageTargetType} type
 * @param {string} id
 * @param {Record<string, any> | undefined} record
 * @param {boolean} isCurrent
 * @returns {ProvenanceNode}
 */
function buildProvenanceNode(type, id, record, isCurrent) {
  const missingLabel =
    type === "objective"
      ? `Missing Objective (${id})`
      : type === "problem"
        ? `Missing Problem (${id})`
        : type === "idea"
          ? `Missing Solution (${id})`
          : `Missing Intent (${id})`;
  if (!record) {
    return {
      type,
      id,
      title: missingLabel,
      subType: type === "problem" ? "Problem" : "",
      status: "",
      missing: true,
      isCurrent,
    };
  }
  return {
    type,
    id,
    title: record.title || "",
    subType: type === "problem" ? record.type || "Problem" : "",
    status: record.status || "",
    missing: false,
    isCurrent,
  };
}

/**
 * Returns the structural provenance spine (top-down: Objective → Problem/Opportunity →
 * Solution → Intent) for a given record.
 *
 * @param {LineageTargetType | string} kind
 * @param {string} id
 * @param {LineageIndex} index
 * @returns {ProvenanceResult}
 */
export function getProvenanceChain(kind, id, index) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  const isValidKind =
    kind === "objective" || kind === "problem" || kind === "idea" || kind === "intent";
  if (!isValidKind || !cleanId || !index) {
    return {
      targetType: String(kind || ""),
      targetId: String(id || ""),
      nodes: [],
    };
  }

  /** @type {ProvenanceNode[]} */
  const nodes = [];

  if (kind === "objective") {
    nodes.push(buildProvenanceNode("objective", cleanId, index.objectivesById.get(cleanId), true));
    return { targetType: kind, targetId: cleanId, nodes };
  }

  if (kind === "problem") {
    const prob = index.problemsById.get(cleanId);
    if (!prob) {
      return {
        targetType: kind,
        targetId: cleanId,
        nodes: [buildProvenanceNode("problem", cleanId, undefined, true)],
      };
    }
    const objIds = index.objectiveIdsByProblemId.get(cleanId) || [];
    for (const oid of objIds) {
      nodes.push(buildProvenanceNode("objective", oid, index.objectivesById.get(oid), false));
    }
    nodes.push(buildProvenanceNode("problem", cleanId, prob, true));
    return { targetType: kind, targetId: cleanId, nodes };
  }

  if (kind === "idea") {
    const idea = index.ideasById.get(cleanId);
    if (!idea) {
      return {
        targetType: kind,
        targetId: cleanId,
        nodes: [buildProvenanceNode("idea", cleanId, undefined, true)],
      };
    }
    const parentProbIds = cleanStringArray(idea.problemIds);
    /** @type {string[]} */
    const ancestorObjIds = [];
    for (const pid of parentProbIds) {
      for (const oid of index.objectiveIdsByProblemId.get(pid) || []) {
        if (!ancestorObjIds.includes(oid)) ancestorObjIds.push(oid);
      }
    }
    for (const oid of ancestorObjIds) {
      nodes.push(buildProvenanceNode("objective", oid, index.objectivesById.get(oid), false));
    }
    for (const pid of parentProbIds) {
      nodes.push(buildProvenanceNode("problem", pid, index.problemsById.get(pid), false));
    }
    nodes.push(buildProvenanceNode("idea", cleanId, idea, true));
    return { targetType: kind, targetId: cleanId, nodes };
  }

  // kind === "intent"
  const intent = index.intentsById.get(cleanId);
  if (!intent) {
    return {
      targetType: kind,
      targetId: cleanId,
      nodes: [buildProvenanceNode("intent", cleanId, undefined, true)],
    };
  }
  const linkedProbIds = index.problemIdsByIntentId.get(cleanId) || [];
  const linkedIdeaIds = index.ideaIdsByIntentId.get(cleanId) || [];
  /** @type {string[]} */
  const ancestorObjIds = [];
  for (const oid of index.objectiveIdsByIntentId.get(cleanId) || []) {
    if (!ancestorObjIds.includes(oid)) ancestorObjIds.push(oid);
  }
  for (const pid of linkedProbIds) {
    for (const oid of index.objectiveIdsByProblemId.get(pid) || []) {
      if (!ancestorObjIds.includes(oid)) ancestorObjIds.push(oid);
    }
  }
  for (const oid of ancestorObjIds) {
    nodes.push(buildProvenanceNode("objective", oid, index.objectivesById.get(oid), false));
  }
  for (const pid of linkedProbIds) {
    nodes.push(buildProvenanceNode("problem", pid, index.problemsById.get(pid), false));
  }
  for (const iid of linkedIdeaIds) {
    nodes.push(buildProvenanceNode("idea", iid, index.ideasById.get(iid), false));
  }
  nodes.push(buildProvenanceNode("intent", cleanId, intent, true));
  return { targetType: kind, targetId: cleanId, nodes };
}

/**
 * @param {EvidenceItem} a
 * @param {EvidenceItem} b
 * @returns {number}
 */
function compareEvidenceNewestFirst(a, b) {
  const aMissing = a.timestampMs === null ? 1 : 0;
  const bMissing = b.timestampMs === null ? 1 : 0;
  if (aMissing !== bMissing) return aMissing - bMissing;
  const diff = (b.timestampMs ?? 0) - (a.timestampMs ?? 0);
  if (diff !== 0) return diff;
  return a.id.localeCompare(b.id);
}

/**
 * Collects the reachable Problem IDs whose Discovery entries count as evidence for a record.
 *
 * @param {LineageTargetType} kind
 * @param {string} cleanId
 * @param {LineageIndex} index
 * @returns {string[]}
 */
function getSourceProblemIds(kind, cleanId, index) {
  if (kind === "problem") {
    return index.problemsById.has(cleanId) ? [cleanId] : [];
  }
  if (kind === "objective") {
    return index.problemIdsByObjectiveId.get(cleanId) || [];
  }
  if (kind === "idea") {
    const idea = index.ideasById.get(cleanId);
    return idea ? cleanStringArray(idea.problemIds) : [];
  }
  // intent
  return index.problemIdsByIntentId.get(cleanId) || [];
}

/**
 * Returns linked Discovery evidence grouped risk-first (`contradicts`, `supports`, `context`),
 * sorted newest-first inside each group, with `via` attribution when inherited.
 *
 * @param {LineageTargetType | string} kind
 * @param {string} id
 * @param {LineageIndex} index
 * @returns {EvidenceGroupsResult}
 */
export function getEvidenceGroups(kind, id, index) {
  /** @type {EvidenceGroupsResult} */
  const empty = {
    contradicts: [],
    supports: [],
    context: [],
    counts: { contradicts: 0, supports: 0, context: 0, total: 0 },
  };
  const cleanId = typeof id === "string" ? id.trim() : "";
  const isValidKind =
    kind === "objective" || kind === "problem" || kind === "idea" || kind === "intent";
  if (!isValidKind || !cleanId || !index) return empty;

  const sourceProblemIds = getSourceProblemIds(kind, cleanId, index);
  const attachVia = kind !== "problem";

  /** @type {Map<string, { relation: LineageRelation, notes: string[], via: EvidenceVia[] }>} */
  const merged = new Map();

  for (const pid of sourceProblemIds) {
    const links = index.directDiscoveryByProblemId.get(pid);
    if (!links) continue;
    const prob = index.problemsById.get(pid);
    const viaEntry =
      attachVia && prob
        ? {
            type: /** @type {"problem"} */ ("problem"),
            id: pid,
            title: prob.title || "",
            subType: prob.type || "Problem",
          }
        : null;

    for (const link of links) {
      let acc = merged.get(link.discoveryId);
      if (!acc) {
        acc = { relation: link.relation, notes: link.note ? [link.note] : [], via: [] };
        merged.set(link.discoveryId, acc);
      } else {
        acc.relation = mergeRelation(acc.relation, link.relation);
        pushNote(acc.notes, link.note);
      }
      if (viaEntry && !acc.via.some((v) => v.id === viaEntry.id)) {
        acc.via.push(viaEntry);
      }
    }
  }

  /** @type {EvidenceItem[]} */
  const contradicts = [];
  /** @type {EvidenceItem[]} */
  const supports = [];
  /** @type {EvidenceItem[]} */
  const context = [];

  for (const [discId, acc] of merged) {
    const entry = index.discoveryById.get(discId);
    const timestamp = entry ? entry.date || entry.createdAt || "" : "";
    /** @type {EvidenceItem} */
    const item = {
      id: discId,
      title: entry ? entry.title || "" : `Missing Discovery (${discId})`,
      subType: entry ? entry.type || "" : "",
      persona: entry ? entry.persona || "" : "",
      timestamp,
      timestampMs: parseTimestampMs(timestamp),
      relation: acc.relation,
      note: acc.notes.join(" · "),
      missing: !entry,
      via: acc.via,
    };
    if (acc.relation === "contradicts") {
      contradicts.push(item);
    } else if (acc.relation === "supports") {
      supports.push(item);
    } else {
      context.push(item);
    }
  }

  contradicts.sort(compareEvidenceNewestFirst);
  supports.sort(compareEvidenceNewestFirst);
  context.sort(compareEvidenceNewestFirst);

  return {
    contradicts,
    supports,
    context,
    counts: {
      contradicts: contradicts.length,
      supports: supports.length,
      context: context.length,
      total: contradicts.length + supports.length + context.length,
    },
  };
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
