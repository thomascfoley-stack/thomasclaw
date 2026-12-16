import { zodSchema } from "ai";
import type { Tool } from "ai";
import {
  hydraCollectionFor,
  hydraQuery,
  isHydraConfigured,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import { instanceOwner, type MemoryHit, searchItems } from "~/server/memory";
import { type PastTurn, searchPastChats } from "../past-chats";
import { failureReason, MEMORY_UNREACHABLE } from "./failure";
import {
  hydraSearchSchema,
  type HydraSearchInput,
} from "./hydra-search.schema";

type Corpus = NonNullable<HydraSearchInput["type"]>;

type SearchResult = {
  found: boolean;
  results: HydraSearchHit[];
  error?: string;
};

export type SearchScope = {
  // False on a turn with memory turned off: only documents are searched, no
  // memories and no past chats.
  memory?: boolean;
  // The part of the current chat that the run has in its context.
  seen?: { conversationId: string; since: Date };
};

const DEFAULT_RESULTS = 8;
// Up to this many results, a document comes with its three best passages.
const FULL_RESULTS = 10;

const chatHit = (turn: PastTurn): HydraSearchHit => ({
  content: turn.text,
  title: turn.title,
  sourceId: `turn_${turn.id}`,
  sourceType: "conversation_turn",
  relevance: turn.relevance,
  updatedAt: turn.at.toISOString(),
});

const itemHit = (item: MemoryHit): HydraSearchHit => ({
  content: item.text,
  ...(item.kind === "document" ? { title: item.title } : {}),
  sourceId: item.id,
  sourceType: item.type,
  relevance: item.relevance,
  updatedAt: item.updatedAt.toISOString(),
  ...(item.bucket ? { bucket: item.bucket } : {}),
  metadata: { ...item.metadata, ...(item.url ? { url: item.url } : {}) },
});

// What is in the app's own database: memories, documents and past chats, with
// one scale for how well they fit.
export async function searchEverything(
  instanceId: string,
  options: SearchScope & { query: string; type: Corpus; limit: number },
): Promise<SearchResult> {
  const { query, limit, memory = true, seen } = options;
  const type = memory ? options.type : "knowledge";
  const [items, chats] = await Promise.allSettled([
    searchItems(instanceOwner(instanceId), {
      query,
      ...(type === "all"
        ? {}
        : { kind: type === "memory" ? "memory" : "document" }),
      limit,
      passages: limit <= FULL_RESULTS ? 3 : 1,
    }),
    memory && type !== "memory"
      ? searchPastChats(instanceId, { query, seen, limit })
      : Promise.resolve([]),
  ]);
  const problem = [items, chats].find((list) => list.status === "rejected");
  if (problem) {
    console.error(
      `[hydra_search] instance=${instanceId} failed:`,
      problem.reason instanceof Error ? problem.reason.message : "unknown",
    );
  }
  const results = [
    ...(items.status === "fulfilled" ? items.value.map(itemHit) : []),
    ...(chats.status === "fulfilled" ? chats.value.map(chatHit) : []),
  ]
    .sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0))
    .slice(0, limit);
  return {
    found: results.length > 0,
    results,
    ...(items.status === "rejected"
      ? { error: "Memories and files couldn't be searched just now." }
      : chats.status === "rejected"
        ? { error: "Earlier chats couldn't be searched just now." }
        : {}),
  };
}

// What HydraDB holds of chats next to the user's documents.
const FROM_CHATS = new Set(["conversation_turn", "agent_exchange"]);

// Everything the user has, whichever store holds it. Read-only. A failure
// never crashes the turn - the model gets found:false plus a short reason.
export function createHydraSearchTool(
  instanceId: string,
  scope: SearchScope = {},
): Tool<HydraSearchInput, SearchResult> {
  const memory = scope.memory ?? true;
  const what = memory
    ? "the user's files, saved links and app content, memories and earlier chats"
    : "the user's files, saved links and app content";
  return {
    description: isHydraConfigured()
      ? "Search the user's ingested knowledge and saved memories with hybrid semantic + keyword retrieval. Returns ranked text chunks with their source titles and relevance scores."
      : `Search ${what} for the words of a question. Returns the parts that fit best, with their titles, kinds and relevance scores.`,
    inputSchema: zodSchema(hydraSearchSchema),
    execute: async ({ query, type = "all", maxResults = DEFAULT_RESULTS }) => {
      if (!isHydraConfigured()) {
        return searchEverything(instanceId, {
          ...scope,
          query,
          type,
          limit: maxResults,
        });
      }
      try {
        const { hits } = await hydraQuery({
          query,
          type: memory ? type : "knowledge",
          maxResults,
          collection: hydraCollectionFor(instanceId),
        });
        const results = memory
          ? hits
          : hits.filter((hit) => !FROM_CHATS.has(hit.sourceType ?? ""));
        return { found: results.length > 0, results };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(`[hydra_search] instance=${instanceId} failed:`, message);
        return {
          found: false,
          results: [],
          error: failureReason(err, MEMORY_UNREACHABLE),
        };
      }
    },
  };
}
