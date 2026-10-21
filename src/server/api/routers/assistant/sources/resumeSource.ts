import { setSourcePaused } from "~/server/assistant/sources/manage";
import { assistantProcedure } from "../assistant-procedure";
import { sourceIdInput } from "./sourceId.schema";

export const resumeSource = assistantProcedure
  .input(sourceIdInput)
  .mutation(async ({ ctx, input }) => {
    await setSourcePaused(ctx.session.user.id, input.sourceId, false);
    return { ok: true as const };
  });
