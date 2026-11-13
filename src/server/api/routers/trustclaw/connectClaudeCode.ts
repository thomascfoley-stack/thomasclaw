import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { encryptSecret } from "~/server/clients/crypto";
import { companyName, isCompanyMember } from "~/server/company/access";
import { parseClaudeCodeToken } from "~/server/harness/claude-token";
import { recordActivity } from "./activity-memory";
import { connectClaudeCodeInput } from "./connectClaudeCode.schema";

// Employees only: Anthropic doesn't let a product offer Claude plan sign-in
// to its users without approval, so this stays inside the company.
export const connectClaudeCode = protectedProcedure
  .input(connectClaudeCodeInput)
  .mutation(async ({ ctx, input }) => {
    if (!isCompanyMember(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `Connecting a Claude plan is for ${companyName()} accounts. Add an Anthropic API key instead.`,
      });
    }
    const parsed = parseClaudeCodeToken(input.token);
    if (!parsed.ok) {
      throw new TRPCError({ code: "BAD_REQUEST", message: parsed.reason });
    }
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
    await db.composioClawInstance.update({
      where: { userId },
      data: {
        claudeCodeToken: encryptSecret(parsed.token),
        claudeCodeConnectedAt: new Date(),
      },
    });
    recordActivity(instance.id, {
      kind: "integration",
      title: "Connected a Claude Code subscription for Ultra Agent",
      key: "harness:claude-code",
    });
    return { ok: true as const };
  });
