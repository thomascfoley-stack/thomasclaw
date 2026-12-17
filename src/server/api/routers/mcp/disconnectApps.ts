import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";

// Ends what every app the person connected can do, renewing included: each has
// to ask again. Part of "Sign out everywhere else".
export const disconnectApps = protectedProcedure.mutation(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  // An approved app that hasn't fetched its tokens yet holds a code
  // (authorization-code.ts), which names the person only inside its value.
  await db.verification.deleteMany({
    where: { value: { contains: `"userId":"${userId}"` } },
  });
  await db.oauthAccessToken.deleteMany({ where: { userId } });
  return { ok: true as const };
});
