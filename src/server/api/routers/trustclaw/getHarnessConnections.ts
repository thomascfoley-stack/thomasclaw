import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";
import { isCompanyMember } from "~/server/company/access";
import { tokenHint } from "~/server/harness/claude-token";

function claudeHint(stored: string): string | null {
  try {
    return tokenHint(decryptSecret(stored));
  } catch {
    return null;
  }
}

// What the Coding subscriptions card and the Ultra Agent switch show. Never
// returns a credential: a hint for the Claude Code token, the account for
// Codex.
export const getHarnessConnections = protectedProcedure.query(
  async ({ ctx }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: {
        claudeCodeToken: true,
        claudeCodeConnectedAt: true,
        codexAuth: true,
        codexAccount: true,
        codexConnectedAt: true,
        codexPairExpiresAt: true,
      },
    });
    const pairingUntil = instance?.codexPairExpiresAt ?? null;
    return {
      claudeCode: {
        allowed: isCompanyMember(ctx.session.user),
        connected: !!instance?.claudeCodeToken,
        hint: instance?.claudeCodeToken
          ? claudeHint(instance.claudeCodeToken)
          : null,
        connectedAt: instance?.claudeCodeConnectedAt ?? null,
      },
      codex: {
        connected: !!instance?.codexAuth,
        account: instance?.codexAccount ?? null,
        connectedAt: instance?.codexConnectedAt ?? null,
        pairingUntil:
          pairingUntil && pairingUntil.getTime() > Date.now()
            ? pairingUntil
            : null,
      },
    };
  },
);
