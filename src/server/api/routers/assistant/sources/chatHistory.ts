import { after } from "next/server";
import { z } from "zod";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import {
  CHAINED_TURN_BUDGET_MS,
  backfillTurnsChained,
  decodeTurnCursor,
} from "~/server/api/routers/trustclaw/turn-backfill";
import { assistantProcedure } from "../assistant-procedure";

export const chatHistoryOutput = z.object({
  hydraConfigured: z.boolean(),
  replies: z.number().int(),
  doneAt: z.string().nullable(),
  // The newest reply recorded so far by the backfill.
  through: z.string().nullable(),
});

// How far the chat-history copy into HydraDB has got (turn-backfill.ts).
export const chatHistory = assistantProcedure
  .output(chatHistoryOutput)
  .query(async ({ ctx }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const [instance, replies] = await Promise.all([
      db.composioClawInstance.findUnique({
        where: { id: instanceId },
        select: {
          hydraTurnBackfillCursor: true,
          hydraTurnBackfillDoneAt: true,
        },
      }),
      db.message.count({
        where: {
          instanceId,
          role: "assistant",
          messageType: "regular",
          conversationId: { not: null },
        },
      }),
    ]);
    return {
      hydraConfigured: isHydraConfigured(),
      replies,
      doneAt: instance?.hydraTurnBackfillDoneAt?.toISOString() ?? null,
      through:
        decodeTurnCursor(
          instance?.hydraTurnBackfillCursor ?? null,
        )?.at.toISOString() ?? null,
    };
  });

// Starts (or resumes) the copy now instead of at the daily sweep.
export const importChatHistory = assistantProcedure.mutation(
  async ({ ctx }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const startedAt = Date.now();
    after(() =>
      backfillTurnsChained({
        instanceId,
        deadlineAt: startedAt + Math.min(CHAINED_TURN_BUDGET_MS, 100_000),
      }).catch((error: unknown) => {
        console.error(
          `[turn-backfill] manual pass failed for ${instanceId}`,
          error instanceof Error ? error.message : error,
        );
      }),
    );
    return { ok: true as const };
  },
);
