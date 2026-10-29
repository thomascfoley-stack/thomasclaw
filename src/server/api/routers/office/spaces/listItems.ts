import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { listSpaceItems } from "~/server/office/spaces/items";
import { spaceIdInput } from "./space-id.schema";

// What the space's memory holds, newest first: ids, kinds and labels from
// Neon, never the content (that lives in HydraDB).
export const listItems = protectedProcedure
  .input(spaceIdInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return listSpaceItems(membership);
  });
