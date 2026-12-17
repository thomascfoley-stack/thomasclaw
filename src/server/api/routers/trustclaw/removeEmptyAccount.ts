import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { emptyAccountProvider } from "~/server/empty-account";

// For somebody who meant to open the account they already have: frees the
// Google account this one holds, and ends its sessions.
export const removeEmptyAccount = protectedProcedure.mutation(
  async ({ ctx }) => {
    const userId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      // Whatever another tab is putting into the account lands before the
      // check, or finds it gone.
      await tx.$executeRaw`
        SELECT 1 FROM "user" WHERE id = ${userId} FOR UPDATE
      `;
      if (!(await emptyAccountProvider(tx, userId))) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "There is something in this account, so it wasn't removed.",
        });
      }
      await tx.user.delete({ where: { id: userId } });
    });
    return { success: true };
  },
);
