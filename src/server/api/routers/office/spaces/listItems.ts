import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { listSpaceItems } from "~/server/office/spaces/items";
import { listItemsInput } from "./listItems.schema";

// What the space's memory holds, newest first: ids, kinds and labels, never
// the content.
export const listItems = protectedProcedure
  .input(listItemsInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return listSpaceItems(membership, input);
  });
