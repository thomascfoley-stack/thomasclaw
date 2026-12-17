import { protectedProcedure } from "~/server/api/trpc";
import { getToolkitsInput } from "./getToolkits.schema";
import { openSession } from "./open-session";

// Composio may keep a logo anywhere, but the browser only takes pictures from
// this host (img-src in next.config.js), which has one for every app.
const LOGOS = "https://logos.composio.dev/";

export const getToolkits = protectedProcedure
  .input(getToolkitsInput)
  .query(async ({ ctx, input }) => {
    const session = await openSession(ctx.session.user.id);

    // 1. Fetch toolkit listing
    const toolkitsResult = await session.toolkits({
      ...(input.search && input.search.length >= 3
        ? { search: input.search }
        : {}),
      ...(input.isConnected !== undefined
        ? { isConnected: input.isConnected }
        : {}),
      limit: input.limit,
      nextCursor: input.cursor,
    });

    if (toolkitsResult.items.length === 0) {
      return { items: [], nextCursor: null };
    }

    // 2. Merge and return
    const items = toolkitsResult.items.map((toolkit) => ({
      slug: toolkit.slug,
      name: toolkit.name,
      logo: toolkit.logo?.startsWith(LOGOS)
        ? toolkit.logo
        : `${LOGOS}api/${toolkit.slug}`,
      noAuth: toolkit.isNoAuth,
      connected: !!toolkit.connection?.isActive,
    }));

    return {
      items,
      nextCursor: toolkitsResult.nextCursor ?? null,
    };
  });
