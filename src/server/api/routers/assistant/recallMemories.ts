import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { recallAssistantMemories } from "~/server/assistant/memory/memory-service";
import {
  recallMemoriesInput,
  recallMemoriesOutput,
} from "~/server/assistant/memory/memory.schema";

// A mutation on purpose: a recall is an explicit lookup the user asks for,
// held only in the mutation's state, never auto-fetched or cached by key.
export const recallMemories = protectedProcedure
  .input(recallMemoriesInput)
  .output(recallMemoriesOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return recallAssistantMemories(ctx.session.user.id, input);
  });
