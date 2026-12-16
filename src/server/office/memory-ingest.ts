import "server-only";
import { db } from "~/server/clients/db";
import {
  HYDRA_MAX_DOCUMENT_BATCH,
  hydraCollectionFor,
  hydraIngestTextDocumentBatch,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { authenticateAgentPass, touchAgentPass } from "./agent-pass";
import { renderMemoryItemDocument } from "./memory-documents";
import {
  MAX_MEMORY_BYTES,
  MAX_MEMORY_ITEMS,
  memoryPayload,
  normalizeMemoryItems,
  type MemoryItem,
} from "./memory-payload";

// One push of "everything that happened" from an outside agent: the pass
// must be live and allowed to report, the body an items list. The owner's
// feed row is created if the agent pushes memory before its first status.
// The items are then saved (keepMemoryItems), or mirrored into the site's own
// HydraDB after the reply (mirrorMemoryItems).

export type MemoryPushResult =
  | { ok: false; status: 401 | 403 | 429 | 400 | 413 | 422; error: string }
  | {
      ok: true;
      userId: string;
      feedName: string;
      items: MemoryItem[];
      dropped: number;
      receivedAt: Date;
    };

export async function ingestMemoryPush(params: {
  token: string | null;
  body: string;
  now?: Date;
}): Promise<MemoryPushResult> {
  const now = params.now ?? new Date();
  const auth = await authenticateAgentPass(params.token, "report", now, {
    minIntervalMs: 0,
  });
  if (!auth.ok) return auth;
  if (Buffer.byteLength(params.body, "utf8") > MAX_MEMORY_BYTES) {
    return { ok: false, status: 413, error: `Body is over ${MAX_MEMORY_BYTES} bytes` };
  }
  let parsed: ReturnType<typeof memoryPayload.safeParse>;
  try {
    parsed = memoryPayload.safeParse(JSON.parse(params.body));
  } catch {
    return { ok: false, status: 400, error: "Body is not valid JSON" };
  }
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: 'Not a memory push: send {"items":[{"bot","text",...}]}',
    };
  }
  const { items, dropped } = normalizeMemoryItems(parsed.data);
  const offered = Array.isArray(parsed.data) ? parsed.data.length : parsed.data.items.length;
  if (offered > MAX_MEMORY_ITEMS) {
    return {
      ok: false,
      status: 422,
      error: `At most ${MAX_MEMORY_ITEMS} items per push (got ${offered}); send the rest in another push`,
    };
  }
  if (items.length === 0) {
    return {
      ok: false,
      status: 422,
      error: "No usable items: each needs a bot and some text",
    };
  }
  await db.officeFeed.upsert({
    where: { userId: auth.pass.userId },
    create: { userId: auth.pass.userId, name: auth.pass.name },
    update: {},
  });
  await touchAgentPass(auth.pass.id, now, { stamp: false });
  return {
    ok: true,
    userId: auth.pass.userId,
    feedName: auth.pass.name,
    items,
    dropped,
    receivedAt: now,
  };
}

// Writes the items into the owner's HydraDB collection and counts what it
// took. Never throws: the push already succeeded, and a context-layer hiccup
// only means the agent's next push (same ids) fills the gap.
export async function mirrorMemoryItems(params: {
  userId: string;
  feedName: string;
  items: MemoryItem[];
  receivedAt: Date;
}): Promise<number> {
  if (!isHydraConfigured()) return 0;
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: params.userId },
    select: { id: true },
  });
  if (!instance) return 0;
  const collection = hydraCollectionFor(instance.id);
  const sources = params.items.map((item) =>
    renderMemoryItemDocument({
      userId: params.userId,
      platform: params.feedName,
      item,
      receivedAt: params.receivedAt,
    }),
  );
  let accepted = 0;
  for (let i = 0; i < sources.length; i += HYDRA_MAX_DOCUMENT_BATCH) {
    const batch = sources.slice(i, i + HYDRA_MAX_DOCUMENT_BATCH);
    try {
      const results = await hydraIngestTextDocumentBatch({ collection, sources: batch });
      const failed = results.filter((r) => r.status === "failed");
      accepted += results.length - failed.length;
      if (failed.length) {
        console.error(
          `[office] HydraDB didn't take ${failed.length} of ${batch.length} memory items for ${instance.id}: ${failed[0]?.error ?? "unknown error"}`,
        );
      }
    } catch (error) {
      console.error(
        `[office] couldn't mirror memory items for ${instance.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (accepted > 0) {
    await db.officeFeed
      .update({
        where: { userId: params.userId },
        data: { memoryCount: { increment: accepted }, lastMemoryAt: params.receivedAt },
      })
      .catch(() => undefined);
  }
  return accepted;
}
