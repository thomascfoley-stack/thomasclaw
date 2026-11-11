import { protectedProcedure } from "~/server/api/trpc";
import { companyName } from "~/server/company/access";
import { ensureCompanyMembership } from "~/server/office/spaces/company";

// Is the viewer in the company brain (joining on the way)? Drives the
// "Share to the company brain" buttons outside the Office.
export const company = protectedProcedure.query(async ({ ctx }) => {
  const spaceId = await ensureCompanyMembership(ctx.session.user);
  return { member: spaceId !== null, spaceId, name: companyName() };
});
