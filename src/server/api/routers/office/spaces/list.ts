import { protectedProcedure } from "~/server/api/trpc";
import { listSpacesForUser } from "~/server/office/spaces/access";

// The spaces this user is in: the building switcher on the Office page.
export const list = protectedProcedure.query(({ ctx }) =>
  listSpacesForUser(ctx.session.user.id),
);
