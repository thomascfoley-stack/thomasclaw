import moment from "moment-timezone";
import type { HydraRelationDetail } from "~/server/clients/hydradb";
import {
  parseFindingChunkId,
  ultraSessionKey,
} from "~/server/ultra-agent/finding-id";
import type {
  GetHydraGraphOutput,
  MemoryGraphEdge,
  MemoryGraphNode,
  MemorySourceKind,
  UltraGraphRun,
} from "./getHydraGraph.schema";

// The explorer draws at most this much. It shows the top slice by default and
// expands on demand, so the cap only bounds the payload (Vercel's 4.5 MB
// response limit) and the browser's layout work.
export const MAX_GRAPH_NODES = 1200;
export const MAX_GRAPH_EDGES = 3000;
const SNIPPET_CHARS = 160;
const MAX_LABEL_CHARS = 120;
const MAX_PREDICATES_PER_EDGE = 4;

// Relations HydraDB derives to link documents (not facts about entities),
// and the entity kinds it uses for the documents themselves.
const STRUCTURAL_PREDICATES = new Set([
  "present_in",
  "same_thread",
  "child_of",
  "parent_of",
]);
const DOCUMENT_TYPES = new Set(["source", "document", "chunk"]);

export interface GraphEvidence {
  relation: HydraRelationDetail;
  kind: MemorySourceKind;
}

// Which Ultra Agent runs and sessions the evidence came from, and its date
// range. Only filled in the ultra scope.
interface Provenance {
  runs: Set<string>;
  sessions: Set<string>;
  firstSeenMs: number | null;
}

interface NodeAcc extends Provenance {
  labels: Map<string, number>;
  types: Map<string, number>;
  weight: number;
  neighbours: Set<string>;
  sources: Map<MemorySourceKind, number>;
  lastSeenMs: number | null;
}

interface RunAcc {
  sessions: Set<string>;
  edges: Set<string>;
  firstMs: number | null;
  lastMs: number | null;
}

interface PredicateAcc {
  label: string;
  fromKey: string;
  count: number;
}

interface EdgeAcc extends Provenance {
  a: string;
  b: string;
  weight: number;
  predicates: Map<string, PredicateAcc>;
  sources: Set<MemorySourceKind>;
  best: { context: string; confidence: number; ms: number } | null;
  confidence: number | null;
  lastSeenMs: number | null;
}

export function entityKey(label: string): string {
  return label.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function cleanLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL_CHARS);
}

export function predicateLabel(predicate: string): string {
  const label = predicate
    .trim()
    .replace(/[_\s]+/g, " ")
    .toLowerCase();
  return label.length > 0 ? label : "related to";
}

export function entityType(type: string | undefined): string {
  const t = type
    ?.trim()
    .replace(/[_\s]+/g, " ")
    .toLowerCase();
  return t && t.length > 0 ? t : "other";
}

export function shortenSnippet(text: string, max = SNIPPET_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function timestampMs(value: string | undefined): number | null {
  if (!value) return null;
  const m = moment.utc(value, moment.ISO_8601);
  return m.isValid() ? m.valueOf() : null;
}

function maxMs(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function minMs(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function provenanceFields(
  acc: Provenance & { lastSeenMs: number | null },
): Pick<MemoryGraphNode, "runs" | "sessions" | "firstAt" | "lastAt"> {
  return {
    runs: [...acc.runs].sort(),
    sessions: [...acc.sessions].sort(),
    ...(acc.firstSeenMs === null
      ? {}
      : { firstAt: moment.utc(acc.firstSeenMs).toISOString() }),
    ...(acc.lastSeenMs === null
      ? {}
      : { lastAt: moment.utc(acc.lastSeenMs).toISOString() }),
  };
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : moment.utc(ms).toISOString();
}

function mostCommon(counts: Map<string, number>, fallback: string): string {
  let best = fallback;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function bump<K>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

function touchNode(
  nodes: Map<string, NodeAcc>,
  key: string,
  label: string,
  type: string | undefined,
): NodeAcc {
  let node = nodes.get(key);
  if (!node) {
    node = {
      labels: new Map(),
      types: new Map(),
      weight: 0,
      neighbours: new Set(),
      sources: new Map(),
      lastSeenMs: null,
      runs: new Set(),
      sessions: new Set(),
      firstSeenMs: null,
    };
    nodes.set(key, node);
  }
  bump(node.labels, cleanLabel(label));
  if (type) bump(node.types, entityType(type));
  return node;
}

function isDocumentLink(r: HydraRelationDetail): boolean {
  if (DOCUMENT_TYPES.has(entityType(r.subjectType))) return true;
  if (DOCUMENT_TYPES.has(entityType(r.objectType))) return true;
  return (
    r.synthesized === true &&
    STRUCTURAL_PREDICATES.has(r.predicate.trim().toLowerCase())
  );
}

// Fold HydraDB's relation evidence into one node per entity (case and spacing
// folded) and one edge per related pair, then keep the strongest slice.
// `ultra` adds which Ultra Agent runs and sessions each entity and link came
// from (read from the evidence's chunk id) and the list of runs; without it
// the output has none of those fields.
export function buildMemoryGraph(
  evidence: GraphEvidence[],
  options: { maxNodes?: number; maxEdges?: number; ultra?: boolean } = {},
): Omit<GetHydraGraphOutput, "status" | "message" | "truncated"> {
  const ultra = options.ultra === true;
  const runs = new Map<string, RunAcc>();
  const maxNodes = options.maxNodes ?? MAX_GRAPH_NODES;
  const maxEdges = options.maxEdges ?? MAX_GRAPH_EDGES;
  const nodes = new Map<string, NodeAcc>();
  const edges = new Map<string, EdgeAcc>();
  let evidenceCount = 0;

  for (const { relation: r, kind } of evidence) {
    if (isDocumentLink(r)) continue;
    const subjectKey = entityKey(r.subject);
    const objectKey = entityKey(r.object);
    if (!subjectKey || !objectKey || subjectKey === "?" || objectKey === "?")
      continue;
    // Self-relations carry no shape and would draw as a loop on one dot.
    if (subjectKey === objectKey) continue;

    evidenceCount += 1;
    const ms = timestampMs(r.timestamp);
    const finding = ultra ? parseFindingChunkId(r.chunkId) : null;
    const session = finding ? ultraSessionKey(finding) : null;
    const subject = touchNode(nodes, subjectKey, r.subject, r.subjectType);
    const object = touchNode(nodes, objectKey, r.object, r.objectType);
    for (const [node, other] of [
      [subject, objectKey],
      [object, subjectKey],
    ] as const) {
      node.weight += 1;
      node.neighbours.add(other);
      bump(node.sources, kind);
      node.lastSeenMs = maxMs(node.lastSeenMs, ms);
      node.firstSeenMs = minMs(node.firstSeenMs, ms);
      if (finding && session) {
        node.runs.add(finding.run);
        node.sessions.add(session);
      }
    }

    const [a, b] =
      subjectKey < objectKey
        ? [subjectKey, objectKey]
        : [objectKey, subjectKey];
    const edgeKey = `${a}\u0000${b}`;
    let edge = edges.get(edgeKey);
    if (!edge) {
      edge = {
        a,
        b,
        weight: 0,
        predicates: new Map(),
        sources: new Set(),
        best: null,
        confidence: null,
        lastSeenMs: null,
        runs: new Set(),
        sessions: new Set(),
        firstSeenMs: null,
      };
      edges.set(edgeKey, edge);
    }
    edge.weight += 1;
    edge.sources.add(kind);
    edge.lastSeenMs = maxMs(edge.lastSeenMs, ms);
    edge.firstSeenMs = minMs(edge.firstSeenMs, ms);
    if (finding && session) {
      edge.runs.add(finding.run);
      edge.sessions.add(session);
      let run = runs.get(finding.run);
      if (!run) {
        run = {
          sessions: new Set(),
          edges: new Set(),
          firstMs: null,
          lastMs: null,
        };
        runs.set(finding.run, run);
      }
      run.sessions.add(session);
      run.edges.add(edgeKey);
      run.firstMs = minMs(run.firstMs, ms);
      run.lastMs = maxMs(run.lastMs, ms);
    }
    if (r.confidence !== undefined) {
      edge.confidence = Math.max(edge.confidence ?? 0, r.confidence);
    }

    const label = predicateLabel(r.predicate);
    const predicateKey = `${subjectKey}\u0000${label}`;
    const predicate = edge.predicates.get(predicateKey);
    if (predicate) predicate.count += 1;
    else
      edge.predicates.set(predicateKey, {
        label,
        fromKey: subjectKey,
        count: 1,
      });

    const context = r.context?.trim();
    if (context) {
      const candidate = {
        context,
        confidence: r.confidence ?? 0,
        ms: ms ?? 0,
      };
      if (
        !edge.best ||
        candidate.confidence > edge.best.confidence ||
        (candidate.confidence === edge.best.confidence &&
          candidate.ms > edge.best.ms)
      ) {
        edge.best = candidate;
      }
    }
  }

  const ranked = [...nodes.entries()]
    .map(([key, acc]) => ({ key, acc, label: mostCommon(acc.labels, key) }))
    .sort(
      (x, y) =>
        y.acc.weight - x.acc.weight ||
        y.acc.neighbours.size - x.acc.neighbours.size ||
        x.label.localeCompare(y.label),
    );
  const kept = ranked.slice(0, maxNodes);
  // Ids are the folded entity keys, stable across refetches so the explorer
  // keeps each entity where the user left it.
  const keptKeys = new Set(kept.map((n) => n.key));

  const candidates = [...edges.values()]
    .filter((e) => keptKeys.has(e.a) && keptKeys.has(e.b))
    .sort(
      (x, y) =>
        y.weight - x.weight || (y.lastSeenMs ?? 0) - (x.lastSeenMs ?? 0),
    );
  const chosen = candidates.slice(0, maxEdges);
  // A node whose every edge fell under the cap would float alone; give it
  // back its strongest one.
  const linked = new Set(chosen.flatMap((e) => [e.a, e.b]));
  for (const edge of candidates.slice(maxEdges)) {
    if (linked.has(edge.a) && linked.has(edge.b)) continue;
    chosen.push(edge);
    linked.add(edge.a);
    linked.add(edge.b);
  }

  const outNodes: MemoryGraphNode[] = kept
    .filter((n) => linked.has(n.key))
    .map((n) => ({
      id: n.key,
      label: n.label,
      type: mostCommon(n.acc.types, "other"),
      degree: n.acc.neighbours.size,
      weight: n.acc.weight,
      sources: [...n.acc.sources.entries()]
        .map(([kind, count]) => ({ kind, count }))
        .sort((x, y) => y.count - x.count),
      lastSeen: isoOrNull(n.acc.lastSeenMs),
      ...(ultra ? provenanceFields(n.acc) : {}),
    }));

  const outEdges: MemoryGraphEdge[] = chosen.map((e) => {
    return {
      id: `${e.a}\u0001${e.b}`,
      source: e.a,
      target: e.b,
      weight: e.weight,
      predicates: [...e.predicates.values()]
        .sort((x, y) => y.count - x.count || x.label.localeCompare(y.label))
        .slice(0, MAX_PREDICATES_PER_EDGE)
        .map((p) => ({ label: p.label, from: p.fromKey, count: p.count })),
      sources: [...e.sources].sort(),
      snippet: e.best ? shortenSnippet(e.best.context) : null,
      confidence: e.confidence,
      lastSeen: isoOrNull(e.lastSeenMs),
      ...(ultra ? provenanceFields(e) : {}),
    };
  });

  const typeCounts = new Map<string, number>();
  const sourceCounts = new Map<MemorySourceKind, number>();
  for (const node of outNodes) {
    bump(typeCounts, node.type);
    for (const s of node.sources) bump(sourceCounts, s.kind);
  }

  return {
    nodes: outNodes,
    edges: outEdges,
    totals: {
      entities: nodes.size,
      relations: edges.size,
      evidence: evidenceCount,
    },
    types: [...typeCounts.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((x, y) => y.count - x.count || x.type.localeCompare(y.type)),
    sources: [...sourceCounts.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((x, y) => y.count - x.count),
    ...(ultra ? { runs: sortUltraRuns(runList(runs)) } : {}),
  };
}

function runList(runs: Map<string, RunAcc>): UltraGraphRun[] {
  return [...runs.entries()].map(([id, acc]) => ({
    id,
    topic: null,
    status: null,
    startedAt: null,
    firstAt: isoOrNull(acc.firstMs),
    lastAt: isoOrNull(acc.lastMs),
    sessions: acc.sessions.size,
    relations: acc.edges.size,
  }));
}

// Newest first: by when the run started, else by its latest evidence. Runs
// with no date at all go last, by id.
export function sortUltraRuns(runs: UltraGraphRun[]): UltraGraphRun[] {
  const when = (run: UltraGraphRun): number =>
    timestampMs(run.startedAt ?? undefined) ??
    timestampMs(run.lastAt ?? run.firstAt ?? undefined) ??
    Number.NEGATIVE_INFINITY;
  return [...runs].sort(
    (x, y) => when(y) - when(x) || x.id.localeCompare(y.id),
  );
}
