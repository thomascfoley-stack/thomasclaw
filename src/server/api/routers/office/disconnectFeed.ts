import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";

// Drops the feed and its snapshot; its token stops working at once. Bot
// documents already mirrored into HydraDB stay as history.
export const disconnectFeed = protectedProcedure.mutation(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  const removed = await db.officeFeed.deleteMany({ where: { userId } });
  if (removed.count) {
    recordActivityForUser(userId, {
      kind: "integration",
      title: "Disconnected the Bot Office feed",
      key: "office_feed",
    });
  }
  return { removed: removed.count > 0 };
});
