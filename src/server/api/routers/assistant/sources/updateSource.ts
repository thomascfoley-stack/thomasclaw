import { after } from "next/server";
import { syncSourceChained } from "~/server/assistant/sources/continue";
import { updateSource as update } from "~/server/assistant/sources/manage";
import { assistantProcedure } from "../assistant-procedure";
import { FIRST_SYNC_BUDGET_MS } from "./enableSource";
import { updateSourceInput } from "./updateSource.schema";

// A wider history window or Slack scope restarts the import; it starts at
// once and keeps going in chained runs until it is done.
export const updateSource = assistantProcedure
  .input(updateSourceInput)
  .mutation(async ({ ctx, input }) => {
    const result = await update(ctx.session.user.id, input);
    if (result.syncNow) {
      after(() =>
        syncSourceChained({
          sourceId: input.sourceId,
          trigger: "manual",
          deadlineAt: Date.now() + FIRST_SYNC_BUDGET_MS,
        }).catch((error: unknown) => {
          console.error(
            `[assistant-sources] restarted import failed source=${input.sourceId}`,
            error instanceof Error ? error.message : error,
          );
        }),
      );
    }
    return { ok: true as const };
  });
