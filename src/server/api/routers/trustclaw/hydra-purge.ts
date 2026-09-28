import { db } from "~/server/clients/db";
import {
  HYDRA_MAX_LIST_PAGE_SIZE,
  hydraCollectionFor,
  hydraDeleteKnowledge,
  hydraDeleteMemories,
  hydraListMemories,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// Bounds a single account deletion's HydraDB work (100 per page).
const MAX_MEMORY_PAGES = 50;

// Erase an instance's memories and knowledge from HydraDB, where they
// actually live - deleting the Neon rows alone would leave them searchable.
// Best-effort: a HydraDB failure is logged and must not block the account
// deletion the user asked for.
export async function purgeInstanceFromHydra(instanceId: string): Promise<void> {
  if (!isHydraConfigured()) return;
  const collection = hydraCollectionFor(instanceId);

  try {
    const sources = await db.knowledgeSource.findMany({
      where: { instanceId },
      select: { hydraId: true },
    });
    await hydraDeleteKnowledge({ collection, ids: sources.map((s) => s.hydraId) });

    // Always list page 1: each deletion shifts the remaining items forward.
    for (let i = 0; i < MAX_MEMORY_PAGES; i++) {
      const { items } = await hydraListMemories({
        collection,
        page: 1,
        pageSize: HYDRA_MAX_LIST_PAGE_SIZE,
      });
      if (items.length === 0) break;
      const deleted = await hydraDeleteMemories({
        collection,
        ids: items.map((m) => m.id),
      });
      // Nothing removed means page 1 would come back identical - stop.
      if (deleted === 0) break;
    }
  } catch (err) {
    console.error(
      `[hydra-purge] instance ${instanceId} not fully purged:`,
      err instanceof Error ? err.message : err,
    );
  }
}
