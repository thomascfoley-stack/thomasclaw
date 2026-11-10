import { after } from "next/server";
import { requireSyncable } from "~/server/knowledge/sources/manage";
import { syncSourceChained } from "~/server/knowledge/sources/continue";
import { sourcesProcedure } from "./sources-procedure";
import { FIRST_SYNC_BUDGET_MS } from "./enableSource";
import { sourceIdInput } from "./sourceId.schema";

// Answers at once; the sync runs after the response and the list query
// shows it as "syncing" until the claim is released.
export const syncSourceNow = sourcesProcedure
  .input(sourceIdInput)
  .mutation(async ({ ctx, input }) => {
    const { sourceId } = await requireSyncable(
      ctx.session.user.id,
      input.sourceId,
    );
    after(() =>
      syncSourceChained({
        sourceId,
        trigger: "manual",
        deadlineAt: Date.now() + FIRST_SYNC_BUDGET_MS,
      }).catch((error: unknown) => {
        console.error(
          `[sources] manual sync failed source=${sourceId}`,
          error instanceof Error ? error.message : error,
        );
      }),
    );
    return { ok: true as const };
  });
