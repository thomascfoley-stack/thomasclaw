import { db } from "~/server/clients/db";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { assistantProcedure } from "../assistant-procedure";
import { setTelegramRoutingInput } from "./setTelegramRouting.schema";

export const setTelegramRouting = assistantProcedure
  .input(setTelegramRoutingInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await db.composioClawInstance.update({
      where: { id: instanceId },
      data: { assistantTelegram: input.enabled },
    });
    return { ok: true as const };
  });
