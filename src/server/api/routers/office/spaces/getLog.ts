import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { withoutInvitedEmail } from "~/server/office/spaces/log";
import { spaceIdInput } from "./space-id.schema";

const RECENT = 60;

// The Space log, newest first.
export const getLog = protectedProcedure
  .input(spaceIdInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    const rows = await db.officeSpaceEvent.findMany({
      where: { spaceId: input.spaceId },
      orderBy: { createdAt: "desc" },
      take: RECENT,
      select: { id: true, kind: true, label: true, createdAt: true, userId: true },
    });
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      label:
        r.kind === "invited" && membership.role !== "owner"
          ? withoutInvitedEmail(r.label)
          : r.label,
      at: r.createdAt.toISOString(),
      mine: r.userId === ctx.session.user.id,
    }));
  });
