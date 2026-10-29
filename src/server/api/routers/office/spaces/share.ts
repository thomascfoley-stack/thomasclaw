import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { shareToSpace } from "~/server/office/spaces/items";
import { shareToSpaceInput } from "./share.schema";

// "Share to <space>": a note from the viewer, into the space's memory.
export const share = protectedProcedure
  .input(shareToSpaceInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return shareToSpace({ membership, title: input.title, text: input.text });
  });
