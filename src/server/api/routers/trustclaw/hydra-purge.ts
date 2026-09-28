import {
  hydraCollectionFor,
  hydraDeleteCollection,
  hydraSkillCollectionFor,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// Erase an instance from HydraDB, where its memories, knowledge and skill
// index actually live - deleting the Neon rows alone would leave them
// searchable. Each instance owns its collections outright, so deleting the
// collections removes everything in them in one call each, including items
// still indexing (which per-id deletes refuse), with no paging to run out of
// time. Best-effort: a failure is logged and must not block the account
// deletion the user asked for.
export async function purgeInstanceFromHydra(
  instanceId: string,
): Promise<void> {
  if (!isHydraConfigured()) return;
  for (const collection of [
    hydraCollectionFor(instanceId),
    hydraSkillCollectionFor(instanceId),
  ]) {
    try {
      await hydraDeleteCollection(collection);
    } catch (err) {
      console.error(
        `[hydra-purge] collection ${collection} not deleted:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
