import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { seatBot } from "~/server/office/spaces/seats";
import { seatBotInput } from "./seat.schema";

// Seats one of the viewer's own bots (or updates its headline).
export const seat = protectedProcedure
  .input(seatBotInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return seatBot({ membership, botId: input.botId, headline: input.headline });
  });
