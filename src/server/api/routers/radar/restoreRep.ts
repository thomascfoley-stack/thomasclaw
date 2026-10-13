import { radarProcedure } from "~/server/api/trpc";
import { applyManualRepAction } from "~/server/radar/rep-actions";
import { restoreRepInput } from "./restoreRep.schema";
import { unwrapManualRepResult } from "./query-helpers";

// Restore an excluded, departed or out-of-scope rep to active.
export const restoreRep = radarProcedure
  .input(restoreRepInput)
  .mutation(async ({ ctx, input }) => {
    const result = await applyManualRepAction(
      { kind: "restore", repId: input.repId },
      ctx.session.user.email,
    );
    return unwrapManualRepResult(result);
  });
