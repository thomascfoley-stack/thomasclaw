import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { newOfficeToken } from "~/server/office/feed-token";
import { connectFeedInput } from "./connectFeed.schema";

// Creates the feed or rotates its token (the old token stops working at
// once; the stored snapshot stays). The plaintext token is returned only here.
export const connectFeed = protectedProcedure
  .input(connectFeedInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const { token, tokenHash, tokenHint } = newOfficeToken();
    const existing = await db.officeFeed.findUnique({
      where: { userId },
      select: { id: true },
    });
    await db.officeFeed.upsert({
      where: { userId },
      create: { userId, name: input.name, tokenHash, tokenHint },
      update: { name: input.name, tokenHash, tokenHint },
    });
    recordActivityForUser(userId, {
      kind: "integration",
      title: existing
        ? `Rotated the Bot Office feed token for ${input.name}`
        : `Connected ${input.name} to Bot Office`,
      text: "An outside agent platform pushes its bots' status to the Bot Office floor.",
      key: "office_feed",
    });
    return { token };
  });
