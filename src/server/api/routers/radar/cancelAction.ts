import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { cancelAction as cancel } from "~/server/radar/actions";
import { cancelActionInput } from "./cancelAction.schema";

export const cancelAction = radarProcedure
  .input(cancelActionInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const res = await cancel({
      actionId: input.actionId,
      actor: { userId: me.id, email: me.email },
    });
    if (!res.ok) throw new TRPCError({ code: res.code, message: res.message });
    return { actionId: input.actionId };
  });
