import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  maySeeEmailOf,
  requireSpaceMember,
} from "~/server/office/spaces/access";
import { listOpenInvites } from "~/server/office/spaces/invites";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";
import { spaceIdInput } from "./space-id.schema";

// One space's settings and members, for the viewer: their role, the open
// invites (owner only), the smoke break's next fire.
export const get = protectedProcedure
  .input(spaceIdInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    const [members, invites, job] = await Promise.all([
      db.officeSpaceMember.findMany({
        where: { spaceId: input.spaceId },
        orderBy: { joinedAt: "asc" },
        select: {
          userId: true,
          role: true,
          joinedAt: true,
          user: { select: { name: true, email: true } },
        },
      }),
      membership.role === "owner" ? listOpenInvites(membership) : [],
      db.cronJob.findFirst({
        where: { spaceId: input.spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND },
        select: { enabled: true, nextRunAt: true },
      }),
    ]);
    return {
      id: membership.space.id,
      name: membership.space.name,
      role: membership.role,
      company: membership.space.company,
      emailIdeas: membership.emailIdeas,
      smokeBreakEnabled: membership.space.smokeBreakEnabled,
      smokeBreakNextRunAt: job?.enabled
        ? (job.nextRunAt?.toISOString() ?? null)
        : null,
      members: members.map((m) => ({
        userId: m.userId,
        name: m.user.name,
        email: maySeeEmailOf(membership, m.userId) ? m.user.email : null,
        role:
          m.role === "owner" || m.userId === membership.space.ownerUserId
            ? "owner"
            : "member",
        joinedAt: m.joinedAt.toISOString(),
        mine: m.userId === ctx.session.user.id,
      })),
      invites,
    };
  });
