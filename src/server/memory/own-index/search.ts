import { hydraQuery, isHydraConfigured } from "~/server/clients/hydradb";
import type { ItemKind } from "../items";
import type { MemoryOwner } from "../owner";
import { storable } from "../passages";
import { inBackground } from "./background";
import { type Connection, ownConnection, recordProblem } from "./connection";
import { PROBLEM_WORDS, problemFrom } from "./problems";

// What their HydraDB found, the best first. Only the id counts: what is shown
// comes from this database. `pieces` are the parts of a document that matched,
// to find the same place in ours.
export type OwnMatch = { kind: ItemKind; id: string; pieces: string[] };

// Nobody waits longer than this for it.
const SEARCH_MS = 2_500;
// After it failed, searches do without it for a while instead of waiting for
// it each time.
const PAUSE_MS = 60_000;
const pausedUntil = new Map<string, number>();

const MAX_RESULTS = 50;
const MIN_RESULTS = 20;
// It always finds something. What is far below its best match isn't one.
const RELATIVE_FLOOR = 0.5;

async function matchesOf(
  connection: Connection,
  kind: ItemKind,
  query: string,
  limit: number,
): Promise<OwnMatch[]> {
  const { hits } = await hydraQuery({
    auth: connection.auth,
    collection: connection.collection,
    query,
    type: kind === "memory" ? "memory" : "knowledge",
    mode: "fast",
    // More than asked for: some can be in other buckets, or forgotten.
    maxResults: Math.min(MAX_RESULTS, Math.max(MIN_RESULTS, limit * 2)),
    timeoutMs: SEARCH_MS,
  });
  const best = Math.max(0, ...hits.map((hit) => hit.relevance ?? 0));
  const matches = new Map<string, OwnMatch>();
  for (const { sourceId, content, relevance } of hits) {
    if (!sourceId || (relevance ?? best) < best * RELATIVE_FLOOR) continue;
    const id = storable(sourceId);
    const match = matches.get(id);
    if (match) match.pieces.push(content);
    else matches.set(id, { kind, id, pieces: [content] });
  }
  return [...matches.values()];
}

async function noteFailure(
  connection: Connection,
  error: Error | null,
): Promise<void> {
  const problem = await problemFrom(error, connection.auth);
  // These don't go away by themselves. The scheduled copy looks again.
  if (problem !== "key" && problem !== "database") return;
  await recordProblem(connection, PROBLEM_WORDS[problem]);
}

// Asks a person's own HydraDB, when they have one: one list per kind. Null when
// there is none or it doesn't answer in time, and then the search here is all
// there is. Never throws.
export async function ownMatches(
  owner: MemoryOwner,
  options: { query: string; kinds: ItemKind[]; limit: number },
): Promise<OwnMatch[][] | null> {
  const { instanceId } = owner;
  if (!instanceId || isHydraConfigured()) return null;
  if ((pausedUntil.get(instanceId) ?? 0) > Date.now()) return null;
  const connection = await ownConnection(instanceId);
  if (!connection || connection.problem) return null;
  const answers = await Promise.allSettled(
    options.kinds.map((kind) =>
      matchesOf(connection, kind, options.query, options.limit),
    ),
  );
  const failed = answers.find((answer) => answer.status === "rejected");
  if (failed) {
    pausedUntil.set(instanceId, Date.now() + PAUSE_MS);
    const error = failed.reason instanceof Error ? failed.reason : null;
    inBackground("a search", () => noteFailure(connection, error));
  }
  const lists = answers.flatMap((answer) =>
    answer.status === "fulfilled" ? [answer.value] : [],
  );
  return lists.length > 0 ? lists : null;
}

// For after a new key, which has nothing to do with how the last one failed.
export function resumeSearch(instanceId: string): void {
  pausedUntil.delete(instanceId);
}
