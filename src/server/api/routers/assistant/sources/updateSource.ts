import { updateSource as update } from "~/server/assistant/sources/manage";
import { assistantProcedure } from "../assistant-procedure";
import { updateSourceInput } from "./updateSource.schema";

export const updateSource = assistantProcedure
  .input(updateSourceInput)
  .mutation(async ({ ctx, input }) => {
    await update(ctx.session.user.id, input);
    return { ok: true as const };
  });
