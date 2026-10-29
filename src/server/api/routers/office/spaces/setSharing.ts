import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { setSeatSharing } from "~/server/office/spaces/seats";
import { setSeatSharingInput } from "./seat.schema";

// The share switch on a seat: on, and the bot's reported lines flow into
// the space's memory and members see its work; off (the default), members
// see the safe card only.
export const setSharing = protectedProcedure
  .input(setSeatSharingInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    await setSeatSharing({
      membership,
      botId: input.botId,
      shareWork: input.shareWork,
    });
    return { shareWork: input.shareWork };
  });
