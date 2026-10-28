import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";

// The connect card: where to push and the feed's last push. Never the token.
export const getFeed = protectedProcedure.query(async ({ ctx }) => {
  const feed = await db.officeFeed.findUnique({
    where: { userId: ctx.session.user.id },
    select: {
      name: true,
      tokenHint: true,
      receivedAt: true,
      generatedAt: true,
      pushCount: true,
      lastError: true,
      lastErrorAt: true,
      createdAt: true,
    },
  });
  return { endpoint: selfUrl("/api/office/feed"), feed };
});
