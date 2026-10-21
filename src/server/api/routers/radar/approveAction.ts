import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import {
  approveAction as approve,
  executeRadarActionOnce,
} from "~/server/radar/actions";
import { approveActionInput } from "./approveAction.schema";

// Approve an outward action on its preview, then execute it once, inline,
// so the dialog can show the outcome (docs/radar-redesign-plan.md 6.7).
export const approveAction = radarProcedure
  .input(approveActionInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const res = await approve({
      actionId: input.actionId,
      actor: { userId: me.id, email: me.email },
      previewHash: input.previewHash,
    });
    if (!res.ok) throw new TRPCError({ code: res.code, message: res.message });
    const outcome = await executeRadarActionOnce(input.actionId);
    return { actionId: input.actionId, outcome };
  });
