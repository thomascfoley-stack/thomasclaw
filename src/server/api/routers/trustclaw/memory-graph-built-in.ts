import moment from "moment-timezone";
import type { ItemBeginning } from "~/server/memory";
import type {
  GetHydraGraphOutput,
  MemoryGraphEdge,
  MemoryGraphNode,
  MemorySourceKind,
} from "./getHydraGraph.schema";
import { MAX_GRAPH_EDGES, shortenSnippet } from "./memory-graph-build";
import {
  sourceKindForDocumentType,
  sourceKindForId,
  sourceKindForKnowledgeSource,
} from "./memory-graph-sources";
import { sharedWords } from "./memory-graph-words";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";

// The memory graph without HydraDB: what is saved, where it is kept, who saved
// it, and the words it shares. Nobody's AI reads anything for it, so it never
// says what a word is (a person, a company).

export type GraphParts = {
  // Newest first.
  items: ItemBeginning[];
  // How many are saved, with the ones left out of `items`.
  total: number;
  buckets: { slug: string; label: string }[];
  // The agents, and the chats that saved something.
  chats: {
    id: string;
    title: string;
    isAgent: boolean;
    // Null follows `defaultBucket`.
    memoryBucket: string | null;
    // The chats hanging off it, whose memories are its own.
    threadIds: string[];
  }[];
  defaultBucket: string;
  // Files and links: which bucket each is in.
  sources: {
    hydraId: string;
    bucketSlug: string;
    kind: string;
    appType: string | null;
  }[];
};

// How many of each are drawn, 1,200 together.
const MAX_MEMORIES = 450;
const MAX_FILES = 250;
const MAX_NOTES = 100;
const MAX_WORDS = 250;
const MAX_CHATS = 100;
const MAX_BUCKETS = 50;
const MAX_WORDS_PER_ITEM = 8;
const LABEL_CHARS = 80;

// In the order the colours go round. The last two share the plain one.
const TYPES = [
  "memory",
  "shared word",
  "file",
  "bucket",
  "agent",
  "chat",
  "note",
] as const;
type NodeType = (typeof TYPES)[number];

// The id says what a node is, so two things with one name stay two nodes.
export const nodeId = {
  bucket: (slug: string) => `bucket:${slug}`,
  item: (item: { kind: string; id: string }) => `${item.kind}:${item.id}`,
  chat: (id: string) => `chat:${id}`,
  // An agent outside the app that reports here; it only has a name.
  bot: (name: string) => `bot:${name}`,
  word: (key: string) => `word:${key}`,
};

const iso = (date: Date) => moment.utc(date).toISOString();

class Graph {
  readonly nodes = new Map<string, MemoryGraphNode>();
  readonly edges = new Map<string, MemoryGraphEdge>();
  readonly linksOf = new Map<string, number>();

  add(id: string, label: string, type: NodeType): void {
    if (this.nodes.has(id)) return;
    this.nodes.set(id, {
      id,
      label: shortenSnippet(label, LABEL_CHARS) || "Untitled",
      type,
      degree: 0,
      weight: 0,
      sources: [],
      lastSeen: null,
    });
  }

  // Reads "<from> <label> <to>". `item` is what the link was found in.
  link(
    from: string,
    label: string,
    to: string,
    item: { kind: MemorySourceKind; at: Date } | null,
  ): void {
    const a = this.nodes.get(from);
    const b = this.nodes.get(to);
    const id = `${from}\u0001${to}`;
    if (!a || !b || this.edges.has(id)) return;
    const lastSeen = item && iso(item.at);
    this.edges.set(id, {
      id,
      source: from,
      target: to,
      weight: 1,
      predicates: [{ label, from, count: 1 }],
      sources: item ? [item.kind] : [],
      snippet: null,
      confidence: null,
      lastSeen,
    });
    for (const node of [a, b]) {
      node.degree += 1;
      node.weight += 1;
      if (!item) continue;
      const source = node.sources.find((s) => s.kind === item.kind);
      if (source) source.count += 1;
      else node.sources.push({ kind: item.kind, count: 1 });
      if (!node.lastSeen || node.lastSeen < lastSeen!) node.lastSeen = lastSeen;
    }
  }
}

function typeOf(item: ItemBeginning): NodeType {
  if (item.kind === "memory") return "memory";
  return item.auto ? "note" : "file";
}

export function buildBuiltInGraph(
  parts: GraphParts,
): Omit<GetHydraGraphOutput, "status" | "message"> {
  const graph = new Graph();
  const sources = new Map(parts.sources.map((s) => [s.hydraId, s]));
  const sourceKind = (item: ItemBeginning): MemorySourceKind => {
    if (item.kind === "memory") return "memory";
    const source = sources.get(item.id);
    return source
      ? sourceKindForKnowledgeSource(source.kind, source.appType)
      : (sourceKindForDocumentType(item.type) ??
          sourceKindForId(item.id) ??
          "knowledge");
  };

  const room: Partial<Record<NodeType, number>> = {
    memory: MAX_MEMORIES,
    file: MAX_FILES,
    note: MAX_NOTES,
  };
  const drawn = parts.items.filter((item) => {
    const type = typeOf(item);
    const left = room[type] ?? 0;
    room[type] = left - 1;
    return left > 0;
  });

  for (const bucket of parts.buckets.slice(0, MAX_BUCKETS)) {
    graph.add(nodeId.bucket(bucket.slug), bucket.label, "bucket");
  }
  // What was in a bucket that is gone is in General.
  const bucketNode = (slug: string) => {
    const id = nodeId.bucket(slug);
    return graph.nodes.has(id) ? id : nodeId.bucket(DEFAULT_MEMORY_BUCKET);
  };
  const chatOf = new Map<string, string>();
  for (const chat of parts.chats.slice(0, MAX_CHATS)) {
    const id = nodeId.chat(chat.id);
    graph.add(id, chat.title, chat.isAgent ? "agent" : "chat");
    for (const each of [chat.id, ...chat.threadIds]) chatOf.set(each, id);
    if (chat.isAgent) {
      const bucket = bucketNode(chat.memoryBucket ?? parts.defaultBucket);
      graph.link(id, "saves to", bucket, null);
    }
  }
  for (const item of drawn) {
    const id = nodeId.item(item);
    const from = { kind: sourceKind(item), at: item.at };
    graph.add(id, item.title, typeOf(item));
    const bucket = item.bucket ?? sources.get(item.id)?.bucketSlug;
    if (bucket) graph.link(id, "saved in", bucketNode(bucket), from);
    const chat = item.conversationId && chatOf.get(item.conversationId);
    if (chat) graph.link(chat, "saved", id, from);
    const bot = item.metadata.bot;
    if (bot) {
      graph.add(nodeId.bot(bot), bot, "agent");
      graph.link(nodeId.bot(bot), "wrote", id, from);
    }
  }

  // Counted over everything that was read, drawn or not.
  const words = sharedWords(
    parts.items.map((item) => ({
      id: nodeId.item(item),
      // A memory's title is how its text begins.
      text:
        item.kind === "memory"
          ? item.beginning
          : `${item.title}\n${item.beginning}`,
    })),
    MAX_WORDS,
  );
  const drawnById = new Map(drawn.map((item) => [nodeId.item(item), item]));
  const wordsIn = new Map<string, number>();
  for (const word of words) {
    const says = word.items.flatMap((itemId) => {
      const item = drawnById.get(itemId);
      const full = (wordsIn.get(itemId) ?? 0) >= MAX_WORDS_PER_ITEM;
      return item && !full ? [{ itemId, item }] : [];
    });
    if (says.length < 2) continue;
    if (graph.edges.size + says.length > MAX_GRAPH_EDGES) break;
    const id = nodeId.word(word.key);
    graph.add(id, word.label, "shared word");
    for (const { itemId, item } of says) {
      wordsIn.set(itemId, (wordsIn.get(itemId) ?? 0) + 1);
      graph.link(itemId, "says", id, { kind: sourceKind(item), at: item.at });
    }
  }

  const nodes = [...graph.nodes.values()]
    .filter((node) => node.degree > 0)
    .sort(
      (a, b) =>
        b.degree - a.degree ||
        (b.lastSeen ?? "").localeCompare(a.lastSeen ?? "") ||
        a.label.localeCompare(b.label),
    );
  for (const node of nodes) node.sources.sort((a, b) => b.count - a.count);
  const sourceCounts = new Map<MemorySourceKind, number>();
  for (const item of drawn) {
    const kind = sourceKind(item);
    sourceCounts.set(kind, (sourceCounts.get(kind) ?? 0) + 1);
  }
  return {
    builtIn: true,
    nodes,
    edges: [...graph.edges.values()],
    totals: {
      entities: nodes.length,
      relations: graph.edges.size,
      evidence: parts.total,
    },
    types: TYPES.flatMap((type) => {
      const count = nodes.filter((node) => node.type === type).length;
      return count > 0 ? [{ type, count }] : [];
    }),
    sources: [...sourceCounts]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count),
    truncated: parts.total > drawn.length,
  };
}
