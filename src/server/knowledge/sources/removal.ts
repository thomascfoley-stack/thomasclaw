import "server-only";
import { HydraError, hydraDeleteKnowledge } from "~/server/clients/hydradb";

// Shared by the personal purge (sync-runner.ts) and the company-brain purge
// (company-share.ts), so both settle strict deletes the same way.

const DEADLINE_RESERVE_MS = 8_000;

export function hasTime(deadlineAt: number): boolean {
  return Date.now() < deadlineAt - DEADLINE_RESERVE_MS;
}

export const STILL_INDEXING =
  "HydraDB is still indexing these items; removal retries on the next sync.";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
}

// One batch of strict HydraDB deletes. A 404 means the item was never there
// (or already removed), which is the same end state; a 409 means HydraDB is
// still indexing it, so it stays for the next attempt. Any other error stops
// the batch. Returns the row ids whose removal HydraDB confirmed.
export async function strictDeleteRows(params: {
  collection: string;
  rows: readonly { id: string; hydraId: string }[];
  deadlineAt: number;
}): Promise<{ confirmed: string[]; error: string | null }> {
  const confirmed: string[] = [];
  let error: string | null = null;
  if (params.rows.length === 0) return { confirmed, error };
  try {
    await hydraDeleteKnowledge({
      collection: params.collection,
      ids: params.rows.map((row) => row.hydraId),
    });
    confirmed.push(...params.rows.map((row) => row.id));
  } catch (batchError) {
    if (batchError instanceof HydraError && batchError.status === 404) {
      confirmed.push(...params.rows.map((row) => row.id));
    } else if (batchError instanceof HydraError && batchError.status === 409) {
      // Mixed batch: settle each id on its own so the ones HydraDB can
      // release now don't wait for the ones still indexing.
      for (const row of params.rows) {
        if (!hasTime(params.deadlineAt)) break;
        try {
          await hydraDeleteKnowledge({
            collection: params.collection,
            ids: [row.hydraId],
          });
          confirmed.push(row.id);
        } catch (single) {
          if (single instanceof HydraError && single.status === 404)
            confirmed.push(row.id);
          else if (!(single instanceof HydraError && single.status === 409)) {
            error = messageOf(single);
            break;
          }
        }
      }
      if (confirmed.length === 0) error ??= STILL_INDEXING;
    } else {
      error = messageOf(batchError);
    }
  }
  return { confirmed, error };
}
