import {
  HYDRA_MAX_DOCUMENT_BATCH,
  HYDRA_MAX_MEMORY_BATCH,
  HYDRA_NO_RESULT_ERROR,
  HydraError,
  hydraIngestTextDocumentBatch,
  hydraSaveMemories,
} from "~/server/clients/hydradb";
import { DEFAULT_MEMORY_BUCKET } from "~/server/api/routers/trustclaw/memory-buckets";
import type { ItemKind } from "../items";
import type { StoredItem } from "../read";
import type { Connection } from "./connection";
import type { Outcome } from "./ledger";
import { type Problem, problemFrom } from "./problems";

export const batchSize = (kind: ItemKind) =>
  kind === "memory" ? HYDRA_MAX_MEMORY_BATCH : HYDRA_MAX_DOCUMENT_BATCH;

// One request. An item without an answer isn't in the result.
async function request(
  connection: Connection,
  kind: ItemKind,
  items: StoredItem[],
  timeoutMs: number,
): Promise<Map<string, Outcome>> {
  const { auth, collection } = connection;
  if (kind === "memory") {
    const { ids, errors } = await hydraSaveMemories({
      auth,
      collection,
      timeoutMs,
      items: items.map((item) => ({
        id: item.id,
        text: item.text,
        bucket: item.bucket ?? DEFAULT_MEMORY_BUCKET,
      })),
    });
    const outcomes = new Map<string, Outcome>(ids.map((id) => [id, "copied"]));
    // An error doesn't say whose it is, which is clear when there is only one.
    const [only] = items;
    if (only && items.length === 1 && errors.length > 0) {
      outcomes.set(only.id, "refused");
    }
    return outcomes;
  }
  const results = await hydraIngestTextDocumentBatch({
    auth,
    collection,
    timeoutMs,
    sources: items.map((item) => ({
      id: item.id,
      title: item.title,
      type: item.type,
      text: item.text,
      timestamp: item.at.toISOString(),
      ...(item.url ? { url: item.url } : {}),
    })),
  });
  return new Map(
    results
      .filter((result) => result.error !== HYDRA_NO_RESULT_ERROR)
      .map((result) => [
        result.id,
        result.status === "failed" ? "refused" : "copied",
      ]),
  );
}

// Sends items and says what became of each, and what stopped it, if anything
// did. One that is refused doesn't take the others with it: what isn't accepted
// together is sent again in smaller parts, down to one by one.
export async function sendItems(
  connection: Connection,
  kind: ItemKind,
  items: StoredItem[],
  timeoutMs: number,
  until: number,
): Promise<{ outcomes: Map<string, Outcome>; problem: Problem | null }> {
  const outcomes = new Map<string, Outcome>();
  let problem: Problem | null = null;

  const send = async (part: StoredItem[]): Promise<void> => {
    const [first] = part;
    if (!first || problem || Date.now() > until) return;
    let answered: Map<string, Outcome>;
    try {
      answered = await request(connection, kind, part, timeoutMs);
    } catch (error) {
      // 409: an earlier version of one of them is still being indexed.
      const indexing = error instanceof HydraError && error.status === 409;
      const why = indexing
        ? "refused"
        : await problemFrom(
            error instanceof Error ? error : null,
            connection.auth,
          );
      if (why !== "refused") {
        problem = why;
        return;
      }
      if (part.length === 1) {
        outcomes.set(first.id, indexing ? "unsure" : "refused");
        return;
      }
      const half = Math.ceil(part.length / 2);
      await send(part.slice(0, half));
      await send(part.slice(half));
      return;
    }
    if (part.length === 1) {
      outcomes.set(first.id, answered.get(first.id) ?? "unsure");
      return;
    }
    const others: StoredItem[] = [];
    for (const item of part) {
      if (answered.get(item.id) === "copied") outcomes.set(item.id, "copied");
      else others.push(item);
    }
    for (const item of others) await send([item]);
  };

  // HydraDB refuses a whole request for one id with a comma.
  const sendable: StoredItem[] = [];
  for (const item of items) {
    if (item.id.includes(",")) outcomes.set(item.id, "refused");
    else sendable.push(item);
  }
  await send(sendable);
  return { outcomes, problem };
}
