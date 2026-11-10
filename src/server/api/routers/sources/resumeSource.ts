import { setSourcePaused } from "~/server/knowledge/sources/manage";
import { sourcesProcedure } from "./sources-procedure";
import { sourceIdInput } from "./sourceId.schema";

export const resumeSource = sourcesProcedure
  .input(sourceIdInput)
  .mutation(async ({ ctx, input }) => {
    await setSourcePaused(ctx.session.user.id, input.sourceId, false);
    return { ok: true as const };
  });
