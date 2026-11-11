import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { describeEdit } from "~/server/agents/review/proposals";
import { clearProposalsFlag } from "~/server/agents/review/proposal-flag";
import { recordActivity } from "./activity-memory";
import { rejectInstructionProposalInput } from "./rejectInstructionProposal.schema";

// The user turned down an agent's suggested instruction edit. The row is
// kept: its fingerprint stops the same edit from being proposed again.
export const rejectInstructionProposal = protectedProcedure
  .input(rejectInstructionProposalInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const proposal = await db.agentInstructionProposal.findFirst({
      where: {
        id: input.id,
        instanceId: instance.id,
        status: "pending",
        conversation: { deletedAt: null },
      },
      select: {
        id: true,
        conversationId: true,
        kind: true,
        before: true,
        after: true,
        conversation: { select: { title: true } },
      },
    });
    if (!proposal) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That suggestion is no longer open.",
      });
    }
    await db.agentInstructionProposal.updateMany({
      where: { id: proposal.id, status: "pending" },
      data: { status: "rejected", decidedAt: new Date() },
    });
    await clearProposalsFlag(proposal.conversationId);
    recordActivity(instance.id, {
      kind: "conversation",
      title: `Rejected ${proposal.conversation.title}'s suggestion to ${describeEdit(proposal)}`,
    });
    return { id: proposal.id };
  });
