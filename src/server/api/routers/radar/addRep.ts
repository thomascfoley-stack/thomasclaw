import { radarProcedure } from "~/server/api/trpc";
import { applyManualRepAction } from "~/server/radar/rep-actions";
import { addRepInput } from "./addRep.schema";
import { unwrapManualRepResult } from "./query-helpers";

function blankToNull(s: string | undefined): string | null {
  return s !== undefined && s !== "" ? s : null;
}

// "Add rep by LinkedIn URL": active and pinned (never auto-removed except
// departed). An existing excluded rep is restored; an existing active one is
// a CONFLICT. The rep's first scan is its baseline.
export const addRep = radarProcedure
  .input(addRepInput)
  .mutation(async ({ ctx, input }) => {
    const result = await applyManualRepAction(
      {
        kind: "add",
        linkedinUrl: input.linkedinUrl,
        competitorSlug: input.competitorSlug,
        name: blankToNull(input.name),
        title: blankToNull(input.title),
      },
      ctx.session.user.email,
    );
    return unwrapManualRepResult(result);
  });
