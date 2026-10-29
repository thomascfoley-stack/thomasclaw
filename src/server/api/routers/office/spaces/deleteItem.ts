import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { deleteSpaceItem } from "~/server/office/spaces/items";
import { deleteSpaceItemInput } from "./share.schema";

export const deleteItem = protectedProcedure
  .input(deleteSpaceItemInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    await deleteSpaceItem({ membership, itemId: input.itemId });
    return { deleted: true };
  });
