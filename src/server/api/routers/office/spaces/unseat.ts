import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { unseatBot } from "~/server/office/spaces/seats";
import { seatRefInput } from "./seat.schema";

export const unseat = protectedProcedure
  .input(seatRefInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    await unseatBot({ membership, botId: input.botId });
    return { unseated: true };
  });
