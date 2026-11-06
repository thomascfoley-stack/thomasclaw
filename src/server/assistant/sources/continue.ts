import "server-only";
import { publishSelfPost } from "~/server/clients/qstash";
import { syncSource, type SyncOutcome, type SyncTrigger } from "./sync-runner";

// A long import (all of a mailbox, every Slack conversation) can't finish in
// one function, and the daily sweep alone would take months. A run that stops
// at its time budget with more to read hands the source to the next run
// through QStash, which reaches the continue route as a fresh request (a
// direct self-call chain is cut off by Vercel's loop detection). Without
// QStash the next sweep picks the source up, as before.

export const SOURCE_CONTINUE_PATH = "/api/assistant/sources/continue";
// One chained run: well inside the 300s function ceiling, with room for the
// lock release and the next publish.
export const CHAINED_SYNC_BUDGET_MS = 240_000;
// Runs per chain. Generous enough for a full mailbox; a chain that somehow
// never finishes stops here and the next sweep starts a fresh one.
export const MAX_CHAIN_HOPS = 500;

export function shouldContinue(outcome: SyncOutcome, hop: number): boolean {
  if (outcome.status === "skipped" || outcome.status === "failed") return false;
  if (!outcome.more || hop >= MAX_CHAIN_HOPS) return false;
  // A rate-limited run waits out the limit and goes on (continueSourceSync
  // delays it). Otherwise a run that saved no page (the provider timing out
  // before the first one) waits for the next sweep instead of spinning.
  return outcome.retryAfterMs !== null || outcome.pages > 0;
}

export async function continueSourceSync(
  sourceId: string,
  outcome: SyncOutcome,
  hop: number,
): Promise<boolean> {
  if (outcome.status === "skipped" || !shouldContinue(outcome, hop))
    return false;
  return publishSelfPost({
    path: SOURCE_CONTINUE_PATH,
    body: { sourceId, hop: hop + 1 },
    // One continuation per run, however often the publish is retried.
    deduplicationId: `asrc-${outcome.runId}`,
    ...(outcome.retryAfterMs !== null
      ? { notBefore: new Date(Date.now() + outcome.retryAfterMs) }
      : {}),
  });
}

// syncSource, then the next run if this one ran out of time mid-import.
export async function syncSourceChained(params: {
  sourceId: string;
  trigger: SyncTrigger;
  deadlineAt: number;
  now?: Date;
  hop?: number;
}): Promise<SyncOutcome> {
  const outcome = await syncSource(params);
  await continueSourceSync(params.sourceId, outcome, params.hop ?? 0).catch(
    (error: unknown) => {
      console.error(
        `[assistant-sources] continuation failed source=${params.sourceId}`,
        error instanceof Error ? error.message : error,
      );
    },
  );
  return outcome;
}
