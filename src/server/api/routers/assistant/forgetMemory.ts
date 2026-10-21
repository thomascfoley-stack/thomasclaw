import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { forgetAssistantMemory } from "~/server/assistant/memory/memory-service";
import {
  forgetMemoryInput,
  forgetMemoryOutput,
} from "~/server/assistant/memory/memory.schema";

export const forgetMemory = protectedProcedure
  .input(forgetMemoryInput)
  .output(forgetMemoryOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return forgetAssistantMemory(ctx.session.user.id, input);
  });
