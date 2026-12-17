// @ts-check
/**
 * @fileoverview Pure Solutioning Graph & Analytics Engine (`discovery -> problem -> idea -> intent`).
 * Builds the unified 4-stage lineage graph, BFS subgraph highlighting, filtering,
 * Opportunity Solution Tree forest, funnel/traceability metrics, and deterministic canvas layout.
 *
 * Guidelines & Agent Considerations:
 * - Lives in `src/core/`: never import from `integrations/`, `ui/`, or `planes/`.
 * - Keep all functions pure and deterministic on caller-supplied collections.
 */

/** @typedef {"discovery" | "problem" | "idea" | "intent"} StageType */
/** @typedef {"discovery-problem" | "problem-idea" | "idea-intent" | "problem-intent"} EdgeKind */
/** @typedef {"all" | "connected" | "gaps"} FilterMode */

/**
 * @typedef {object} GraphNode
 * @property {string} key
 * @property {StageType} type
 * @property {string} id
 * @property {string} title
 * @property {string} summary
 * @property {string} status
 * @property {string} subType
 * @property {string} persona
 * @property {string[]} tags
 * @property {string} date
 * @property {string} updatedAt
 * @property {Record<string, any>} raw
 * @property {string[]} inEdgeKeys
 * @property {string[]} outEdgeKeys
 * @property {boolean} isOrphan
 */

/**
 * @typedef {object} GraphEdge
 * @property {string} key
 * @property {EdgeKind} kind
 * @property {string} fromKey
 * @property {string} toKey
 * @property {string} relation
 * @property {string} note
 * @property {boolean} viaIdea
 */

/**
 * @typedef {object} SolutioningGraph
 * @property {Map<string, GraphNode>} nodes
 * @property {GraphNode[]} nodeList
 * @property {{ discovery: GraphNode[], problem: GraphNode[], idea: GraphNode[], intent: GraphNode[] }} byStage
 * @property {GraphEdge[]} edges
 * @property {Map<string, GraphEdge>} edgeByKey
 */

export const STAGE_ORDER = /** @type {const} */ (["discovery", "problem", "idea", "intent"]);

const STAGE_SET = new Set(STAGE_ORDER);
const CANVAS_COLUMN_X = /** @type {const} */ ([48, 368, 688, 1008]);
const CANVAS_START_Y = 64;
const CANVAS_ROW_HEIGHT = 124;

/**
 * @param {StageType} type
 * @param {string} id
 * @returns {string}
 */
export function makeNodeKey(type, id) {
  return `${type}:${id}`;
}

/**
 * @param {string} key
 * @returns {{ type: StageType, id: string } | null}
 */
export function parseNodeKey(key) {
  if (typeof key !== "string") return null;
  const idx = key.indexOf(":");
  if (idx <= 0) return null;
  const type = key.slice(0, idx);
  const id = key.slice(idx + 1);
  if (!STAGE_SET.has(/** @type {StageType} */ (type)) || !id) return null;
  return { type: /** @type {StageType} */ (type), id };
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function toStringArray(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function nonEmptyString(raw) {
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * @param {StageType} type
 * @param {Record<string, any>} raw
 * @returns {GraphNode | null}
 */
function createGraphNode(type, raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = nonEmptyString(raw.id);
  if (!id) return null;

  let summary = "";
  let subType = "";
  let status = nonEmptyString(raw.status);
  let persona = "";
  let date = nonEmptyString(raw.date);

  if (type === "discovery") {
    summary = nonEmptyString(raw.summary) || nonEmptyString(raw.rawNotes);
    subType = nonEmptyString(raw.type) || "Interview";
    persona = nonEmptyString(raw.persona);
  } else if (type === "problem") {
    summary = nonEmptyString(raw.summary);
    subType = nonEmptyString(raw.type) || "Problem";
  } else if (type === "idea") {
    summary = nonEmptyString(raw.description);
  } else {
    summary = nonEmptyString(raw.why) || nonEmptyString(raw.scope);
    subType = nonEmptyString(raw.product);
    date = nonEmptyString(raw.start);
  }

  return {
    key: makeNodeKey(type, id),
    type,
    id,
    title: nonEmptyString(raw.title) || id,
    summary,
    status,
    subType,
    persona,
    tags: toStringArray(raw.tags),
    date: date || nonEmptyString(raw.createdAt),
    updatedAt: nonEmptyString(raw.updatedAt),
    raw,
    inEdgeKeys: [],
    outEdgeKeys: [],
    isOrphan: true,
  };
}

/**
 * @param {GraphNode[]} nodeList
 * @param {GraphEdge[]} rawEdges
 * @returns {SolutioningGraph}
 */
function finalizeGraph(nodeList, rawEdges) {
  /** @type {Map<string, GraphNode>} */
  const nodes = new Map();
  /** @type {{ discovery: GraphNode[], problem: GraphNode[], idea: GraphNode[], intent: GraphNode[] }} */
  const byStage = { discovery: [], problem: [], idea: [], intent: [] };

  for (const node of nodeList) {
    if (nodes.has(node.key)) continue;
    const cloned = {
      ...node,
      tags: [...node.tags],
      inEdgeKeys: [],
      outEdgeKeys: [],
      isOrphan: true,
    };
    nodes.set(cloned.key, cloned);
    byStage[cloned.type].push(cloned);
  }

  /** @type {GraphEdge[]} */
  const edges = [];
  /** @type {Map<string, GraphEdge>} */
  const edgeByKey = new Map();

  for (const edge of rawEdges) {
    const fromNode = nodes.get(edge.fromKey);
    const toNode = nodes.get(edge.toKey);
    if (!fromNode || !toNode) continue;
    const clonedEdge = { ...edge };
    edges.push(clonedEdge);
    edgeByKey.set(clonedEdge.key, clonedEdge);
    fromNode.outEdgeKeys.push(clonedEdge.key);
    toNode.inEdgeKeys.push(clonedEdge.key);
  }

  for (const node of nodes.values()) {
    node.isOrphan = node.inEdgeKeys.length === 0 && node.outEdgeKeys.length === 0;
  }

  return {
    nodes,
    nodeList: Array.from(nodes.values()),
    byStage,
    edges,
    edgeByKey,
  };
}

/**
 * Builds a complete 4-stage SolutioningGraph from cockpit collections.
 *
 * @param {{
 *   discoveryEntries?: Record<string, any>[],
 *   problems?: Record<string, any>[],
 *   ideas?: Record<string, any>[],
 *   intents?: Record<string, any>[],
 * }} [collections]
 * @returns {SolutioningGraph}
 */
export function buildSolutioningGraph(collections = {}) {
  const cols = collections || {};
  const discoveryEntries = Array.isArray(cols.discoveryEntries) ? cols.discoveryEntries : [];
  const problems = Array.isArray(cols.problems) ? cols.problems : [];
  const ideas = Array.isArray(cols.ideas) ? cols.ideas : [];
  const intents = Array.isArray(cols.intents) ? cols.intents : [];

  /** @type {GraphNode[]} */
  const rawNodes = [];
  for (const d of discoveryEntries) {
    const node = createGraphNode("discovery", d);
    if (node) rawNodes.push(node);
  }
  for (const p of problems) {
    const node = createGraphNode("problem", p);
    if (node) rawNodes.push(node);
  }
  for (const i of ideas) {
    const node = createGraphNode("idea", i);
    if (node) rawNodes.push(node);
  }
  for (const intent of intents) {
    const node = createGraphNode("intent", intent);
    if (node) rawNodes.push(node);
  }

  /** @type {Map<string, GraphEdge>} */
  const mergedEdges = new Map();

  /**
   * @param {EdgeKind} kind
   * @param {string} fromKey
   * @param {string} toKey
   * @param {string} relation
   * @param {string} note
   * @param {boolean} viaIdea
   */
  function upsertEdge(kind, fromKey, toKey, relation, note, viaIdea) {
    const key = `${kind}:${fromKey}->${toKey}`;
    const existing = mergedEdges.get(key);
    if (!existing) {
      mergedEdges.set(key, { key, kind, fromKey, toKey, relation, note, viaIdea });
      return;
    }
    if (note && !existing.note) existing.note = note;
    if (viaIdea) existing.viaIdea = true;
  }

  // 1. Discovery -> Problem (problem.linkedDiscovery first so relation/note take precedence)
  for (const prob of problems) {
    if (!prob || typeof prob !== "object") continue;
    const pid = nonEmptyString(prob.id);
    if (!pid || !Array.isArray(prob.linkedDiscovery)) continue;
    for (const link of prob.linkedDiscovery) {
      if (!link || typeof link !== "object") continue;
      const did = nonEmptyString(link.discoveryId);
      if (!did) continue;
      const rel = link.relation === "contradicts" ? "contradicts" : "supports";
      const note = nonEmptyString(link.note);
      upsertEdge("discovery-problem", makeNodeKey("discovery", did), makeNodeKey("problem", pid), rel, note, false);
    }
  }
  for (const disc of discoveryEntries) {
    if (!disc || typeof disc !== "object") continue;
    const did = nonEmptyString(disc.id);
    if (!did) continue;
    for (const pid of toStringArray(disc.linkedProblems)) {
      upsertEdge("discovery-problem", makeNodeKey("discovery", did), makeNodeKey("problem", pid), "supports", "", false);
    }
  }

  // 2. Problem -> Idea (idea.problemIds) and Idea -> Intent (idea.promotedIntentId / intent.sourceIdeaId)
  /** @type {Set<string>} */
  const problemIntentViaIdeaPairs = new Set();

  for (const idea of ideas) {
    if (!idea || typeof idea !== "object") continue;
    const ideaId = nonEmptyString(idea.id);
    if (!ideaId) continue;
    const ideaKey = makeNodeKey("idea", ideaId);
    for (const pid of toStringArray(idea.problemIds)) {
      upsertEdge("problem-idea", makeNodeKey("problem", pid), ideaKey, "", "", false);
    }
    const promotedIntentId = nonEmptyString(idea.promotedIntentId);
    if (promotedIntentId) {
      upsertEdge("idea-intent", ideaKey, makeNodeKey("intent", promotedIntentId), "", "", false);
      for (const pid of toStringArray(idea.problemIds)) {
        problemIntentViaIdeaPairs.add(`${pid}::${promotedIntentId}`);
      }
    }
  }

  for (const intent of intents) {
    if (!intent || typeof intent !== "object") continue;
    const intentId = nonEmptyString(intent.id);
    if (!intentId) continue;
    const sourceIdeaId = nonEmptyString(intent.sourceIdeaId);
    if (sourceIdeaId) {
      upsertEdge("idea-intent", makeNodeKey("idea", sourceIdeaId), makeNodeKey("intent", intentId), "", "", false);
      const sourceIdea = ideas.find((item) => item && item.id === sourceIdeaId);
      if (sourceIdea) {
        for (const pid of toStringArray(sourceIdea.problemIds)) {
          problemIntentViaIdeaPairs.add(`${pid}::${intentId}`);
        }
      }
    }
  }

  // 3. Problem -> Intent (intent.problemIds + problem.linkedIntentIds)
  for (const intent of intents) {
    if (!intent || typeof intent !== "object") continue;
    const intentId = nonEmptyString(intent.id);
    if (!intentId) continue;
    for (const pid of toStringArray(intent.problemIds)) {
      const viaIdea = problemIntentViaIdeaPairs.has(`${pid}::${intentId}`);
      upsertEdge("problem-intent", makeNodeKey("problem", pid), makeNodeKey("intent", intentId), "", "", viaIdea);
    }
  }
  for (const prob of problems) {
    if (!prob || typeof prob !== "object") continue;
    const pid = nonEmptyString(prob.id);
    if (!pid) continue;
    for (const intentId of toStringArray(prob.linkedIntentIds)) {
      const viaIdea = problemIntentViaIdeaPairs.has(`${pid}::${intentId}`);
      upsertEdge("problem-intent", makeNodeKey("problem", pid), makeNodeKey("intent", intentId), "", "", viaIdea);
    }
  }

  return finalizeGraph(rawNodes, Array.from(mergedEdges.values()));
}

/**
 * Traverses upstream and downstream from `selectedKey` using BFS.
 *
 * @param {SolutioningGraph} graph
 * @param {string | null | undefined} selectedKey
 * @returns {{
 *   selectedKey: string | null,
 *   upstreamKeys: Set<string>,
 *   downstreamKeys: Set<string>,
 *   connectedNodeKeys: Set<string>,
 *   connectedEdgeKeys: Set<string>,
 * }}
 */
export function computeLineageSubgraph(graph, selectedKey) {
  /** @type {Set<string>} */
  const upstreamKeys = new Set();
  /** @type {Set<string>} */
  const downstreamKeys = new Set();
  /** @type {Set<string>} */
  const connectedNodeKeys = new Set();
  /** @type {Set<string>} */
  const connectedEdgeKeys = new Set();

  if (!selectedKey || !graph.nodes.has(selectedKey)) {
    return { selectedKey: null, upstreamKeys, downstreamKeys, connectedNodeKeys, connectedEdgeKeys };
  }

  connectedNodeKeys.add(selectedKey);

  // Upstream BFS
  const upQueue = [selectedKey];
  while (upQueue.length > 0) {
    const currentKey = /** @type {string} */ (upQueue.shift());
    const node = /** @type {GraphNode} */ (graph.nodes.get(currentKey));
    for (const edgeKey of node.inEdgeKeys) {
      connectedEdgeKeys.add(edgeKey);
      const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
      if (!upstreamKeys.has(edge.fromKey)) {
        upstreamKeys.add(edge.fromKey);
        connectedNodeKeys.add(edge.fromKey);
        upQueue.push(edge.fromKey);
      }
    }
  }

  // Downstream BFS
  const downQueue = [selectedKey];
  while (downQueue.length > 0) {
    const currentKey = /** @type {string} */ (downQueue.shift());
    const node = /** @type {GraphNode} */ (graph.nodes.get(currentKey));
    for (const edgeKey of node.outEdgeKeys) {
      connectedEdgeKeys.add(edgeKey);
      const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
      if (!downstreamKeys.has(edge.toKey)) {
        downstreamKeys.add(edge.toKey);
        connectedNodeKeys.add(edge.toKey);
        downQueue.push(edge.toKey);
      }
    }
  }

  return {
    selectedKey,
    upstreamKeys,
    downstreamKeys,
    connectedNodeKeys,
    connectedEdgeKeys,
  };
}

/**
 * @param {SolutioningGraph} graph
 * @param {GraphNode} node
 * @returns {boolean}
 */
function hasUpstreamDiscovery(graph, node) {
  const sub = computeLineageSubgraph(graph, node.key);
  for (const key of sub.upstreamKeys) {
    if (key.startsWith("discovery:")) return true;
  }
  return false;
}

/**
 * @param {SolutioningGraph} graph
 * @param {GraphNode} node
 * @returns {boolean}
 */
function isGapNode(graph, node) {
  if (node.type === "discovery") {
    return node.outEdgeKeys.length === 0;
  }
  if (node.type === "problem") {
    const hasDiscovery = node.inEdgeKeys.length > 0;
    const hasDownstream = node.outEdgeKeys.length > 0;
    return !hasDiscovery || !hasDownstream;
  }
  if (node.type === "idea") {
    const hasProblem = node.inEdgeKeys.length > 0;
    const hasIntent = node.outEdgeKeys.length > 0;
    return !hasProblem || !hasIntent;
  }
  return !hasUpstreamDiscovery(graph, node);
}

/**
 * @param {GraphNode} node
 * @param {string} cleanQuery
 * @returns {boolean}
 */
function matchesQuery(node, cleanQuery) {
  const haystack = [
    node.id,
    node.title,
    node.summary,
    node.status,
    node.subType,
    node.persona,
    ...node.tags,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(cleanQuery);
}

/**
 * Filters a SolutioningGraph by search query and mode ("all" | "connected" | "gaps").
 *
 * @param {SolutioningGraph} graph
 * @param {string} [query]
 * @param {FilterMode} [mode]
 * @returns {SolutioningGraph}
 */
export function filterSolutioningGraph(graph, query = "", mode = "all") {
  const cleanQuery = String(query || "").trim().toLowerCase();
  const visibleNodes = graph.nodeList.filter((node) => {
    if (mode === "connected" && node.isOrphan) return false;
    if (mode === "gaps" && !isGapNode(graph, node)) return false;
    if (cleanQuery && !matchesQuery(node, cleanQuery)) return false;
    return true;
  });
  return finalizeGraph(visibleNodes, graph.edges);
}

/**
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
function toPercent(part, total) {
  if (total === 0) return 0;
  return Math.round((part / total) * 100);
}

/**
 * Computes funnel counts, conversion rates, gaps, and per-Intent evidence traceability matrix.
 *
 * @param {SolutioningGraph} graph
 */
export function computeFunnelMetrics(graph) {
  const { discovery, problem, idea, intent } = graph.byStage;

  const discoveryMappedCount = discovery.filter((n) => n.outEdgeKeys.length > 0).length;
  const problemBackedCount = problem.filter((n) => n.inEdgeKeys.length > 0).length;
  const problemToIdeaCount = problem.filter((n) =>
    n.outEdgeKeys.some((ek) => graph.edgeByKey.get(ek)?.kind === "problem-idea")
  ).length;
  const ideaPromotedCount = idea.filter((n) => n.outEdgeKeys.length > 0).length;

  const unmappedDiscovery = discovery.filter((n) => n.outEdgeKeys.length === 0);
  const unaddressedProblems = problem.filter((n) => n.outEdgeKeys.length === 0);
  const orphanIdeas = idea.filter((n) => n.inEdgeKeys.length === 0);

  /** @type {GraphNode[]} */
  const unbackedIntents = [];

  const matrixRows = intent.map((intentNode) => {
    const sub = computeLineageSubgraph(graph, intentNode.key);
    /** @type {GraphNode[]} */
    const linkedIdeas = [];
    /** @type {GraphNode[]} */
    const linkedProblems = [];
    /** @type {GraphNode[]} */
    const linkedDiscoveries = [];

    for (const key of sub.upstreamKeys) {
      const upNode = /** @type {GraphNode} */ (graph.nodes.get(key));
      if (upNode.type === "idea") linkedIdeas.push(upNode);
      else if (upNode.type === "problem") linkedProblems.push(upNode);
      else linkedDiscoveries.push(upNode);
    }

    let supportsCount = 0;
    let contradictsCount = 0;
    for (const edgeKey of sub.connectedEdgeKeys) {
      const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
      if (edge.kind !== "discovery-problem") continue;
      if (edge.relation === "contradicts") contradictsCount += 1;
      else supportsCount += 1;
    }

    if (linkedDiscoveries.length === 0) {
      unbackedIntents.push(intentNode);
    }

    /** @type {"Strong" | "Partial" | "Unbacked"} */
    let strength = "Unbacked";
    if (supportsCount >= 1 && linkedIdeas.length >= 1 && linkedProblems.length >= 1) {
      strength = "Strong";
    } else if (linkedIdeas.length > 0 || linkedProblems.length > 0) {
      strength = "Partial";
    }

    return {
      intent: intentNode,
      ideas: linkedIdeas,
      problems: linkedProblems,
      discoveries: linkedDiscoveries,
      supportsCount,
      contradictsCount,
      strength,
    };
  });

  const discoveryBackedIntentCount = intent.length - unbackedIntents.length;

  return {
    counts: {
      discovery: discovery.length,
      problem: problem.length,
      idea: idea.length,
      intent: intent.length,
    },
    rates: {
      discoveryToProblem: toPercent(discoveryMappedCount, discovery.length),
      problemBackedByDiscovery: toPercent(problemBackedCount, problem.length),
      problemToIdea: toPercent(problemToIdeaCount, problem.length),
      ideaToIntent: toPercent(ideaPromotedCount, idea.length),
      intentBackedByDiscovery: toPercent(discoveryBackedIntentCount, intent.length),
    },
    gaps: {
      unbackedIntents,
      unaddressedProblems,
      orphanIdeas,
      unmappedDiscovery,
    },
    matrixRows,
  };
}

/**
 * Builds an Opportunity Solution Tree (OST) forest rooted at Problems/Opportunities.
 *
 * @param {SolutioningGraph} graph
 */
export function buildOstForest(graph) {
  const trees = graph.byStage.problem.map((problem) => {
    /** @type {Array<{ node: GraphNode, relation: string, note: string }>} */
    const discoveries = [];
    for (const edgeKey of problem.inEdgeKeys) {
      const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
      const discNode = /** @type {GraphNode} */ (graph.nodes.get(edge.fromKey));
      discoveries.push({ node: discNode, relation: edge.relation, note: edge.note });
    }

    /** @type {Array<{ idea: GraphNode, intents: GraphNode[] }>} */
    const ideaBranches = [];
    /** @type {GraphNode[]} */
    const directIntents = [];

    for (const edgeKey of problem.outEdgeKeys) {
      const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
      const targetNode = /** @type {GraphNode} */ (graph.nodes.get(edge.toKey));
      if (edge.kind === "problem-idea") {
        /** @type {GraphNode[]} */
        const intents = [];
        for (const outKey of targetNode.outEdgeKeys) {
          const outEdge = /** @type {GraphEdge} */ (graph.edgeByKey.get(outKey));
          const intentNode = /** @type {GraphNode} */ (graph.nodes.get(outEdge.toKey));
          intents.push(intentNode);
        }
        ideaBranches.push({ idea: targetNode, intents });
      } else if (!edge.viaIdea) {
        directIntents.push(targetNode);
      }
    }

    const score =
      discoveries.length +
      ideaBranches.length * 2 +
      ideaBranches.reduce((sum, b) => sum + b.intents.length * 3, 0) +
      directIntents.length * 2;

    return { problem, discoveries, ideaBranches, directIntents, score };
  });

  trees.sort((a, b) => b.score - a.score);

  const unmappedDiscovery = graph.byStage.discovery.filter((n) => n.outEdgeKeys.length === 0);
  const orphanIdeas = graph.byStage.idea.filter((n) => n.inEdgeKeys.length === 0);
  const unbackedIntents = graph.byStage.intent.filter((n) => n.inEdgeKeys.length === 0);

  return {
    trees: trees.map(({ problem, discoveries, ideaBranches, directIntents }) => ({
      problem,
      discoveries,
      ideaBranches,
      directIntents,
    })),
    unmappedDiscovery,
    orphanIdeas,
    unbackedIntents,
  };
}

/**
 * Computes deterministic 4-column coordinates ordered by upstream barycenter to reduce edge crossings.
 *
 * @param {SolutioningGraph} graph
 * @returns {Map<string, { x: number, y: number }>}
 */
export function computeInitialCanvasLayout(graph) {
  /** @type {Map<string, { x: number, y: number }>} */
  const positions = new Map();

  STAGE_ORDER.forEach((stage, stageIdx) => {
    const columnNodes = [...graph.byStage[stage]];
    if (stageIdx > 0) {
      columnNodes.sort((a, b) => {
        const avgY = (/** @type {GraphNode} */ node) => {
          const ys = [];
          for (const edgeKey of node.inEdgeKeys) {
            const edge = /** @type {GraphEdge} */ (graph.edgeByKey.get(edgeKey));
            const pos = /** @type {{ x: number, y: number }} */ (positions.get(edge.fromKey));
            ys.push(pos.y);
          }
          if (ys.length === 0) return Number.MAX_SAFE_INTEGER;
          return ys.reduce((sum, val) => sum + val, 0) / ys.length;
        };
        return avgY(a) - avgY(b);
      });
    }

    const x = /** @type {number} */ (CANVAS_COLUMN_X[stageIdx]);
    columnNodes.forEach((node, rowIdx) => {
      positions.set(node.key, {
        x,
        y: CANVAS_START_Y + rowIdx * CANVAS_ROW_HEIGHT,
      });
    });
  });

  return positions;
}
