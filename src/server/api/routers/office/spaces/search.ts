import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { searchSpace } from "~/server/office/spaces/search";
import { searchSpaceInput } from "./search.schema";

// In-app search over the space's memory, every hit with who it came from.
// Unlike the agent's tool this one reports a failure.
export const search = protectedProcedure
  .input(searchSpaceInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return {
      hits: await searchSpace({ membership, query: input.query, passages: 1 }),
    };
  });
