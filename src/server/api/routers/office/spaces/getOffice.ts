import { protectedProcedure } from "~/server/api/trpc";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { loadSpaceOffice } from "~/server/office/spaces/load-space";
import { firstName } from "~/server/office/spaces/log";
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
        ownerName: firstName(
          floor.members.find((member) => member.role === "owner")?.name,
        ),
        // Only HydraDB draws one.
        graph: isHydraConfigured(),
      },
      members: floor.members,
      bots: floor.bots,
    };
  });
