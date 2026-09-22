import {
  hydraCollectionFor,
  hydraIngestMemories,
  hydraQuery,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// HydraDB as the instance's durable memory layer, layered over pgvector.
// pgvector stays the fast, always-on store; when HydraDB is configured every
// memory is mirrored into the instance's own collection so it also lives in
// the context graph, and per-turn recall draws from both. Everything here is
// best-effort - a HydraDB outage must never fail a save or a turn.

export interface HydraRecallHit {
  content: string;
  relevance?: number;
}

// Mirror memories into HydraDB. Returns how many landed; never throws.
export async function rememberInHydra(
  instanceId: string,
  texts: string[],
  options: { infer?: boolean } = {},
): Promise<number> {
  if (!isHydraConfigured()) return 0;
  try {
    const { saved } = await hydraIngestMemories({
      texts,
      collection: hydraCollectionFor(instanceId),
      infer: options.infer,
    });
    return saved;
  } catch (err) {
    console.error(
      `[hydra-memory] remember failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return 0;
  }
}

// Per-turn recall from the instance's HydraDB memories. "fast" mode keeps the
// added latency on the hot path small; never throws.
export async function recallFromHydra(
  instanceId: string,
  query: string,
  maxResults: number,
): Promise<HydraRecallHit[]> {
  if (!isHydraConfigured()) return [];
  try {
    const { hits } = await hydraQuery({
      query,
      type: "memory",
      maxResults,
      collection: hydraCollectionFor(instanceId),
      mode: "fast",
    });
    return hits.map((h) => ({ content: h.content, relevance: h.relevance }));
  } catch (err) {
    console.error(
      `[hydra-memory] recall failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}

// Merge two recall lists into one bounded, de-duplicated list. The primary
// list wins ties; near-duplicates (same text modulo case/whitespace) are
// dropped so mirrored memories don't appear twice and the cap keeps the
// injected context from growing with the number of stores.
export function mergeRecall(
  primary: string[],
  secondary: string[],
  max: number,
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const text of [...primary, ...secondary]) {
    const key = text.trim().toLowerCase().replace(/\s+/g, " ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(text);
    if (merged.length >= max) break;
  }
  return merged;
}
