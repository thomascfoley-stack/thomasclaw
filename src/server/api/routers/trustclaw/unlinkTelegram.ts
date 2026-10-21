import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";

export const unlinkTelegram = protectedProcedure.mutation(async ({ ctx }) => {
  const userId = ctx.session.user.id;

  return db.$transaction(async (tx) => {
    const instance = await tx.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No Claw by Composio instance found",
      });
    }

    await tx.composioClawInstance.update({
      where: { id: instance.id },
      data: {
        telegramChatId: null,
        telegramLinkToken: null,
        telegramLinkTokenExpiresAt: null,
      },
    });
    recordActivity(instance.id, {
      kind: "integration",
      title: "Unlinked Telegram",
    });

    return { success: true };
  });
});
