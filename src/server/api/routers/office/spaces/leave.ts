import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { companyOnlyRule } from "~/server/office/spaces/company";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { spaceIdInput } from "./space-id.schema";

// A member leaves; their seats go with them. The owner can't leave their
// own space (delete it instead, later).
export const leave = protectedProcedure
  .input(spaceIdInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const membership = await requireSpaceMember(userId, input.spaceId);
    if (membership.space.company) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: companyOnlyRule("leave"),
      });
    }
    if (membership.role === "owner") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "You own this space, so you can't leave it.",
      });
    }
    await db.$transaction([
      db.officeSpaceSeat.deleteMany({
        where: { spaceId: input.spaceId, userId },
      }),
      db.officeSpaceMember.deleteMany({
        where: { spaceId: input.spaceId, userId },
      }),
    ]);
    await logSpaceEvent(input.spaceId, {
      userId,
      kind: "left",
      label: `${firstName(ctx.session.user.name)} left`,
    });
    return { left: true };
  });
