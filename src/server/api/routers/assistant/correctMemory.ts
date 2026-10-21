import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { correctAssistantMemory } from "~/server/assistant/memory/memory-service";
import {
  correctMemoryInput,
  memoryWriteOutput,
} from "~/server/assistant/memory/memory.schema";

export const correctMemory = protectedProcedure
  .input(correctMemoryInput)
  .output(memoryWriteOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return correctAssistantMemory(ctx.session.user.id, input);
  });
