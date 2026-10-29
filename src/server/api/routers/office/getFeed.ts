import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";
import { listAgentPasses } from "~/server/office/agent-pass";

// The "Agents you brought" card: where to push, the live passes, and the
// last push. Never a token.
export const getFeed = protectedProcedure.query(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  const [feed, passes] = await Promise.all([
    db.officeFeed.findUnique({
      where: { userId },
      select: {
        name: true,
        receivedAt: true,
        generatedAt: true,
        pushCount: true,
        memoryCount: true,
        lastMemoryAt: true,
        lastError: true,
        lastErrorAt: true,
        createdAt: true,
      },
    }),
    listAgentPasses(userId),
  ]);
  return { endpoint: selfUrl("/api/office/feed"), feed, passes };
});
