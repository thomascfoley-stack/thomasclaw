import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { saveAssistantMemory } from "~/server/assistant/memory/memory-service";
import {
  memoryWriteOutput,
  saveMemoryInput,
} from "~/server/assistant/memory/memory.schema";

export const saveMemory = protectedProcedure
  .input(saveMemoryInput)
  .output(memoryWriteOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return saveAssistantMemory(ctx.session.user.id, input);
  });
