import { protectedProcedure } from "~/server/api/trpc";
import { listSpacesForUser } from "~/server/office/spaces/access";
import { ensureCompanyMembership } from "~/server/office/spaces/company";

// The spaces this user is in: the building switcher on the Office page.
// An employee's first visit puts them in the company brain.
export const list = protectedProcedure.query(async ({ ctx }) => {
  await ensureCompanyMembership(ctx.session.user);
  return listSpacesForUser(ctx.session.user.id);
});
