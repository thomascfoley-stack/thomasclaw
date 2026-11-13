import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { disconnectHarnessInput } from "./disconnectHarness.schema";

// Deletes our copy of the credential. It does not sign the session out at
// Anthropic or OpenAI; the card says where to do that.
export const disconnectHarness = protectedProcedure
  .input(disconnectHarnessInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }
    const claude = input.harness === "claude_code";
    await db.composioClawInstance.update({
      where: { userId },
      data: claude
        ? { claudeCodeToken: null, claudeCodeConnectedAt: null }
        : {
            codexAuth: null,
            codexAccount: null,
            codexConnectedAt: null,
            codexPairHash: null,
            codexPairExpiresAt: null,
          },
    });
    recordActivity(instance.id, {
      kind: "integration",
      title: `Disconnected the ${claude ? "Claude Code" : "Codex"} subscription`,
      key: claude ? "harness:claude-code" : "harness:codex",
    });
    return { ok: true as const };
  });
