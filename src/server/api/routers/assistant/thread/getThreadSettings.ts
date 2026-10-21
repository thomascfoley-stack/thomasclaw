import { z } from "zod";
import { db } from "~/server/clients/db";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { assistantProcedure } from "../assistant-procedure";

export const threadSettingsOutput = z.object({
  telegramLinked: z.boolean(),
  telegramRouted: z.boolean(),
});

export const getThreadSettings = assistantProcedure
  .output(threadSettingsOutput)
  .query(async ({ ctx }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const instance = await db.composioClawInstance.findUniqueOrThrow({
      where: { id: instanceId },
      select: { telegramChatId: true, assistantTelegram: true },
    });
    return {
      telegramLinked: instance.telegramChatId !== null,
      telegramRouted: instance.assistantTelegram,
    };
  });
