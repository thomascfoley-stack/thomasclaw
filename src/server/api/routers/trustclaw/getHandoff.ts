import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { handoffIsStale } from "./agent/handoff/handoff";
import { settleStaleHandoffs } from "./agent/handoff/handoff-store";
import {
  handoffViewSelect,
  toHandoffView,
} from "./agent/handoff/handoff-view";
import { getHandoffInput } from "./getHandoff.schema";

// One handoff between two of the caller's agents, for the card in the
// delegating agent's thread (it polls this while the handoff is open).
export const getHandoff = protectedProcedure
  .input(getHandoffInput)
  .query(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Handoff not found" });
    }
    const where = { id: input.id, instanceId: instance.id };
    let row = await db.agentHandoff.findFirst({
      where,
      select: handoffViewSelect,
    });
    if (!row) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Handoff not found" });
    }
    // A handoff whose run died is closed here, so the card stops spinning.
    if (handoffIsStale(row, new Date())) {
      await settleStaleHandoffs({
        instanceId: instance.id,
        toConversationId: row.to.id,
      });
      row =
        (await db.agentHandoff.findFirst({
          where,
          select: handoffViewSelect,
        })) ?? row;
    }
    return toHandoffView(row);
  });
