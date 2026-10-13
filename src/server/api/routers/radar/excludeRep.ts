import { radarProcedure } from "~/server/api/trpc";
import { applyManualRepAction } from "~/server/radar/rep-actions";
import { excludeRepInput } from "./excludeRep.schema";
import { unwrapManualRepResult } from "./query-helpers";

// "Remove from Radar": status excluded, never auto-reactivated by the roster.
export const excludeRep = radarProcedure
  .input(excludeRepInput)
  .mutation(async ({ ctx, input }) => {
    const reason = input.reason?.trim();
    const result = await applyManualRepAction(
      {
        kind: "exclude",
        repId: input.repId,
        reason: reason !== undefined && reason !== "" ? reason : null,
      },
      ctx.session.user.email,
    );
    return unwrapManualRepResult(result);
  });
