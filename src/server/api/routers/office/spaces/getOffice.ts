import { protectedProcedure } from "~/server/api/trpc";
import { loadSpaceOffice } from "~/server/office/spaces/load-space";
import { spaceIdInput } from "./space-id.schema";

// The space's floor for this viewer: every member's seated bots, each in
// its owner's corner, with other members' bots reduced to the safe card
// unless their owner shares their work.
export const getOffice = protectedProcedure
  .input(spaceIdInput)
  .query(async ({ ctx, input }) => {
    const floor = await loadSpaceOffice(ctx.session.user.id, input.spaceId);
    return {
      now: floor.now,
      space: {
        id: floor.membership.space.id,
        name: floor.membership.space.name,
        role: floor.membership.role,
      },
      members: floor.members,
      bots: floor.bots,
    };
  });
