import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { revokeAgentPass as revoke } from "~/server/office/agent-pass";
import { revokeAgentPassInput } from "./revokeAgentPass.schema";

// The pass stops working on the agent's next call. The stored snapshot and
// everything already mirrored into memory stay.
export const revokeAgentPass = protectedProcedure
  .input(revokeAgentPassInput)
  .mutation(async ({ ctx, input }) => {
    const revoked = await revoke({
      userId: ctx.session.user.id,
      passId: input.passId,
    });
    if (!revoked) {
      throw new TRPCError({ code: "NOT_FOUND", message: "No such pass." });
    }
    return { revoked: true };
  });
