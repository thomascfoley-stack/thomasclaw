import { after } from "next/server";
import { enableSource as enable } from "~/server/knowledge/sources/manage";
import { syncSourceChained } from "~/server/knowledge/sources/continue";
import { sourcesProcedure } from "./sources-procedure";
import { enableSourceInput, enableSourceOutput } from "./enableSource.schema";

// A tRPC route may run for 120s in total; the first sync gets most of it
// and resumes from its checkpoint on the next manual or daily sync.
export const FIRST_SYNC_BUDGET_MS = 90_000;

export const enableSource = sourcesProcedure
  .input(enableSourceInput)
  .output(enableSourceOutput)
  .mutation(async ({ ctx, input }) => {
    const result = await enable(ctx.session.user.id, input);
    after(() =>
      syncSourceChained({
        sourceId: result.sourceId,
        trigger: "manual",
        deadlineAt: Date.now() + FIRST_SYNC_BUDGET_MS,
      }).catch((error: unknown) => {
        console.error(
          `[sources] first sync failed source=${result.sourceId}`,
          error instanceof Error ? error.message : error,
        );
      }),
    );
    return result;
  });
