import {
  hydraListKnowledgeSources,
  type HydraAuth,
} from "~/server/clients/hydradb";
import {
  ULTRA_AGENT_OPS_COLLECTION,
  ULTRA_AGENT_RUN_KIND,
  ULTRA_AGENT_RUN_SOURCE_PREFIX,
} from "./collections";

export interface UltraRunMetadata {
  topic: string | null;
  status: string | null;
  startedAt: string | null;
}

const LIST_TIMEOUT_MS = 20_000;

function text(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed;
}

// What each run was about, from its bookkeeping source in the ops
// collection: one list call, keyed by run id. Throws when HydraDB doesn't
// answer; the graph still draws without it.
export async function loadUltraRunMetadata(
  auth: HydraAuth,
): Promise<Map<string, UltraRunMetadata>> {
  const { items } = await hydraListKnowledgeSources({
    collection: ULTRA_AGENT_OPS_COLLECTION,
    filter: { kind: ULTRA_AGENT_RUN_KIND },
    timeoutMs: LIST_TIMEOUT_MS,
    auth,
  });
  const out = new Map<string, UltraRunMetadata>();
  for (const item of items) {
    const run =
      text(item.metadata.run) ??
      (item.id.startsWith(ULTRA_AGENT_RUN_SOURCE_PREFIX)
        ? text(item.id.slice(ULTRA_AGENT_RUN_SOURCE_PREFIX.length))
        : null);
    if (!run) continue;
    out.set(run, {
      topic: text(item.metadata.topic),
      status: text(item.metadata.status),
      startedAt: text(item.metadata.startedAt),
    });
  }
  return out;
}
