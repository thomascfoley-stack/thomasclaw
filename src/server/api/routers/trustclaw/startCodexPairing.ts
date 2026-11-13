import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { originFromHeaders } from "~/server/mcp/oauth-policy";
import {
  codexConnectCommand,
  mintPairingCode,
  PAIR_TTL_MS,
} from "~/server/harness/pairing";

// Mints a fresh single-use pairing code (replacing any earlier one) and
// returns the command that delivers a Codex sign-in with it. The code is
// only ever returned here.
export const startCodexPairing = protectedProcedure.mutation(
  async ({ ctx }) => {
    const origin = originFromHeaders(ctx.headers);
    if (!origin) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Couldn't work out this site's address.",
      });
    }
    const { code, hash } = mintPairingCode();
    const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
    const updated = await db.composioClawInstance.updateMany({
      where: { userId: ctx.session.user.id },
      data: { codexPairHash: hash, codexPairExpiresAt: expiresAt },
    });
    if (updated.count === 0) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }
    return { command: codexConnectCommand(origin, code), expiresAt };
  },
);
