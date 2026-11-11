import { db } from "~/server/clients/db";
import {
  HydraError,
  hydraCollectionFor,
  hydraQuery,
  isHydraConfigured,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import { AGENT_EXCHANGE_ENTITY, agentIdFromExchangeId } from "./agent-exchange";
import { ROOM_DECISION_ORIGIN, isRoomDecisionId } from "./room-decision";

// What the user's other agents already concluded on this turn's topic:
// answers they gave each other, results of handoffs, and room decisions.
// Recalled next to the agent's own memories and labelled with where each
// came from. It reads only those shared records (agent-exchange.ts,
// room-decision.ts), never another agent's bucket, so one agent's private
// memories stay out of another's. Like per-turn memory recall it never
// throws: a turn still answers when HydraDB doesn't.

export type SharedRecallHit = {
  kind: "agent" | "room";
  // The agent that said it, or the room that decided it.
  from: string;
  text: string;
};

const DEFAULT_LIMIT = 4;
const EXCHANGE_CANDIDATES = 12;
const DECISION_CANDIDATES = 6;
const FALLBACK_CANDIDATES = 30;
// Injected every turn, so keep only hits close to the best one.
const RELATIVE_FLOOR = 0.5;
const HIT_MAX = 700;

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function nearBest(hits: HydraSearchHit[]): HydraSearchHit[] {
  const best = Math.max(0, ...hits.map((hit) => hit.relevance ?? 0));
  if (best <= 0) return hits;
  return hits.filter(
    (hit) =>
      hit.relevance === undefined || hit.relevance >= best * RELATIVE_FLOOR,
  );
}

// "Scout answered Atlas (2026-11-10 14:02 UTC)" -> "Scout": the name an
// exchange was written under, for an agent that has since been removed.
export function agentNameFromExchangeTitle(
  title: string | undefined,
): string | null {
  const match = /^(.+?) (?:answered|finished work for) /.exec(title ?? "");
  return match?.[1]?.trim() ? match[1].trim() : null;
}

export function roomNameFromDecision(text: string): string | null {
  const match = /Decision in the room "([^"]{1,120})"/.exec(text);
  return match?.[1] ?? null;
}

// Pure: turns the two result lists into the labelled lines for the prompt.
export function pickSharedRecall(input: {
  exchanges: HydraSearchHit[];
  decisions: HydraSearchHit[];
  selfConversationId: string;
  // Current names of the user's agents, by conversation id.
  agentNames: ReadonlyMap<string, string>;
  // What memory recall already put in this turn's prompt.
  alreadyRecalled: readonly string[];
  limit?: number;
}): SharedRecallHit[] {
  const seen = new Set(input.alreadyRecalled.map(normalize));
  const candidates: Array<SharedRecallHit & { relevance: number }> = [];

  const exchanges = input.exchanges.filter((hit) => {
    const agentId = agentIdFromExchangeId(hit.sourceId);
    // This agent's own answers are already its thread history.
    return agentId !== null && agentId !== input.selfConversationId;
  });
  for (const hit of nearBest(exchanges)) {
    const agentId = agentIdFromExchangeId(hit.sourceId);
    if (!agentId) continue;
    candidates.push({
      kind: "agent",
      from:
        input.agentNames.get(agentId) ??
        agentNameFromExchangeTitle(hit.title) ??
        "another agent",
      text: hit.content,
      relevance: hit.relevance ?? 0,
    });
  }

  const decisions = input.decisions.filter(
    (hit) =>
      isRoomDecisionId(hit.sourceId) ||
      hit.metadata?.origin === ROOM_DECISION_ORIGIN,
  );
  for (const hit of nearBest(decisions)) {
    candidates.push({
      kind: "room",
      from: roomNameFromDecision(hit.content) ?? "a room",
      text: hit.content,
      relevance: hit.relevance ?? 0,
    });
  }

  const out: SharedRecallHit[] = [];
  for (const candidate of candidates.sort(
    (a, b) => b.relevance - a.relevance,
  )) {
    const key = normalize(candidate.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: candidate.kind,
      from: candidate.from,
      text: clip(candidate.text, HIT_MAX),
    });
    if (out.length >= (input.limit ?? DEFAULT_LIMIT)) break;
  }
  return out;
}

// One filtered query; when HydraDB refuses the filter (400), a wider
// unfiltered one that pickSharedRecall narrows by document id.
async function filteredQuery(
  params: Parameters<typeof hydraQuery>[0],
  filter: Record<string, string>,
): Promise<HydraSearchHit[]> {
  try {
    const { hits } = await hydraQuery({
      ...params,
      additionalMetadataFilter: filter,
    });
    return hits;
  } catch (error) {
    if (!(error instanceof HydraError && error.status === 400)) throw error;
    const { hits } = await hydraQuery({
      ...params,
      maxResults: FALLBACK_CANDIDATES,
    });
    return hits;
  }
}

export async function recallFromOtherAgents(params: {
  instanceId: string;
  selfConversationId: string;
  query: string;
  alreadyRecalled?: readonly string[];
  limit?: number;
}): Promise<SharedRecallHit[]> {
  const query = params.query.trim();
  if (!isHydraConfigured() || !query) return [];
  const collection = hydraCollectionFor(params.instanceId);
  try {
    const [exchanges, decisions] = await Promise.allSettled([
      filteredQuery(
        {
          query,
          type: "knowledge",
          collection,
          mode: "fast",
          maxResults: EXCHANGE_CANDIDATES,
        },
        { entity: AGENT_EXCHANGE_ENTITY },
      ),
      filteredQuery(
        {
          query,
          type: "memory",
          collection,
          mode: "fast",
          maxResults: DECISION_CANDIDATES,
        },
        { origin: ROOM_DECISION_ORIGIN },
      ),
    ]);
    if (exchanges.status === "rejected" && decisions.status === "rejected") {
      throw exchanges.reason instanceof Error
        ? exchanges.reason
        : new Error("shared recall failed");
    }
    const exchangeHits =
      exchanges.status === "fulfilled" ? exchanges.value : [];
    const decisionHits =
      decisions.status === "fulfilled" ? decisions.value : [];

    const agentIds = [
      ...new Set(
        exchangeHits.flatMap((hit) => {
          const id = agentIdFromExchangeId(hit.sourceId);
          return id ? [id] : [];
        }),
      ),
    ];
    // Scoped to this account: an id that isn't one of its chats gets no name.
    const rows =
      agentIds.length > 0
        ? await db.conversation.findMany({
            where: { instanceId: params.instanceId, id: { in: agentIds } },
            select: { id: true, title: true },
          })
        : [];
    return pickSharedRecall({
      exchanges: exchangeHits,
      decisions: decisionHits,
      selfConversationId: params.selfConversationId,
      agentNames: new Map(rows.map((row) => [row.id, row.title])),
      alreadyRecalled: params.alreadyRecalled ?? [],
      ...(params.limit ? { limit: params.limit } : {}),
    });
  } catch (error) {
    console.error(
      `[shared-recall] failed for instance ${params.instanceId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return [];
  }
}

// Room decisions are General memories, so memory recall may already have put
// one in the prompt: drop those, so nothing is said twice.
export function withoutRecalled(
  hits: SharedRecallHit[],
  memories: readonly string[],
): SharedRecallHit[] {
  const recalled = memories.map(normalize);
  return hits.filter((hit) => {
    const key = normalize(hit.text.replace(/…$/, ""));
    return !recalled.some((memory) => memory.startsWith(key));
  });
}
