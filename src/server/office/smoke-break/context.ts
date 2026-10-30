import "server-only";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraQuery,
  hydraRadarCollection,
  isHydraConfigured,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import { searchMemoriesForContext } from "~/server/api/routers/trustclaw/agent/tools/memory-search";
import { messageText } from "../app-bots";
import { SMOKE_BREAK_JOB_KIND } from "./job";

// Before the night, the office combs through everything it knows: saved
// memories, the knowledge layer (synced mail, Slack, calendar, meetings,
// CRM, chat turns, Grok Bot's activity), Radar's team dataset, what the
// owner asked the agents this week and what the scheduled tasks reported.
// Every participant reads the same briefing, so the argument starts from
// the real business instead of a guess. Each source fails soft.

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SNIPPET = 320;
const BRIEFING_MAX = 9_000;

const MEMORY_QUERIES = [
  "business strategy, priorities and goals",
  "customers, deals and pipeline",
  "product, pricing and roadmap",
  "competitors and market",
  "what the owner cares about and how they like to work",
];

const KNOWLEDGE_QUERIES = [
  "customer conversations, deals and pipeline this week",
  "product feedback, complaints and feature requests",
  "competitor and market news",
  "meetings, calls and follow-ups",
  "agents waiting on the owner, blocked work and decisions",
];

const RADAR_QUERIES = [
  "accounts to act on now",
  "CEO leads and competitor activity",
];

export type ContextCounts = {
  memories: number;
  knowledge: number;
  radar: number;
  asks: number;
  results: number;
};

export type SmokeBreakContext = {
  memory: string[];
  briefing: string;
  counts: ContextCounts;
};

function clip(text: string, max = SNIPPET): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function dedupeHits(hits: HydraSearchHit[], limit: number): HydraSearchHit[] {
  const seen = new Set<string>();
  const out: HydraSearchHit[] = [];
  for (const hit of hits.sort(
    (a, b) => (b.relevance ?? 0) - (a.relevance ?? 0),
  )) {
    const key = hit.sourceId ?? hit.title ?? hit.content.slice(0, 80);
    if (seen.has(key) || !hit.content.trim()) continue;
    seen.add(key);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

async function searchMany(
  queries: string[],
  collection: string,
  perQuery: number,
): Promise<HydraSearchHit[]> {
  const results = await Promise.all(
    queries.map((query) =>
      hydraQuery({
        query,
        type: "knowledge",
        maxResults: perQuery,
        collection,
        mode: "fast",
      })
        .then((r) => r.hits)
        .catch(() => [] as HydraSearchHit[]),
    ),
  );
  return results.flat();
}

export async function gatherContext(params: {
  instanceId: string;
  radar: boolean;
  now?: Date;
}): Promise<SmokeBreakContext> {
  const since = new Date((params.now ?? new Date()).getTime() - WEEK_MS);
  const hydra = isHydraConfigured();

  const [memoryLists, knowledgeHits, radarHits, asks, results] =
    await Promise.all([
      Promise.all(
        MEMORY_QUERIES.map((q) =>
          searchMemoriesForContext(params.instanceId, q, undefined, 6)
            .then((r) => r.memories)
            .catch(() => [] as string[]),
        ),
      ),
      hydra
        ? searchMany(
            KNOWLEDGE_QUERIES,
            hydraCollectionFor(params.instanceId),
            5,
          )
        : Promise.resolve([] as HydraSearchHit[]),
      hydra && params.radar
        ? searchMany(RADAR_QUERIES, hydraRadarCollection(), 6)
        : Promise.resolve([] as HydraSearchHit[]),
      db.message
        .findMany({
          where: {
            instanceId: params.instanceId,
            role: "user",
            messageType: "regular",
            createdAt: { gte: since },
          },
          orderBy: { createdAt: "desc" },
          take: 40,
          select: { content: true },
        })
        .catch(() => []),
      db.cronRun
        .findMany({
          where: {
            instanceId: params.instanceId,
            status: "succeeded",
            startedAt: { gte: since },
            resultText: { not: null },
            job: { kind: { not: SMOKE_BREAK_JOB_KIND } },
          },
          orderBy: { startedAt: "desc" },
          take: 8,
          select: { resultText: true, job: { select: { prompt: true } } },
        })
        .catch(() => []),
    ]);

  const memory = [...new Set(memoryLists.flat().map((m) => clip(m, 240)))]
    .filter(Boolean)
    .slice(0, 24);
  const knowledge = dedupeHits(knowledgeHits, 15);
  const radar = dedupeHits(radarHits, 8);
  const askLines = [
    ...new Set(
      asks
        .map((m) => messageText(m.content))
        .filter((t): t is string => !!t)
        .map((t) => clip(t, 200)),
    ),
  ].slice(0, 12);
  const resultLines = results.map(
    (r) =>
      `${clip(r.job.prompt.split("\n")[0] ?? r.job.prompt, 80)}: ${clip(r.resultText ?? "", 260)}`,
  );

  const hitLine = (h: HydraSearchHit) =>
    `- ${h.title ? `${clip(h.title, 90)}: ` : ""}${clip(h.content)}`;
  const sections = [
    knowledge.length
      ? `From the company's knowledge (mail, Slack, meetings, CRM, chats, other agents):\n${knowledge.map(hitLine).join("\n")}`
      : "",
    radar.length
      ? `From Radar (competitor and account signals):\n${radar.map(hitLine).join("\n")}`
      : "",
    askLines.length
      ? `What the owner asked the agents this week:\n${askLines.map((t) => `- ${t}`).join("\n")}`
      : "",
    resultLines.length
      ? `What the scheduled tasks reported this week:\n${resultLines.map((t) => `- ${t}`).join("\n")}`
      : "",
  ].filter(Boolean);
  let briefing = sections.join("\n\n");
  if (briefing.length > BRIEFING_MAX) {
    briefing = `${briefing.slice(0, BRIEFING_MAX - 1)}…`;
  }

  return {
    memory,
    briefing,
    counts: {
      memories: memory.length,
      knowledge: knowledge.length,
      radar: radar.length,
      asks: askLines.length,
      results: resultLines.length,
    },
  };
}
