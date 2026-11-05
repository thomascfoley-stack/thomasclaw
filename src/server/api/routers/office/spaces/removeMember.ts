import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  requireSpaceMember,
  requireSpaceOwner,
} from "~/server/office/spaces/access";
import { companyOnlyRule } from "~/server/office/spaces/company";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { spaceMemberInput } from "./member.schema";

// Owner only. The member's seats go with them (their bots leave the floor
// and stop flowing into memory); what they already shared stays until the
// owner deletes it.
export const removeMember = protectedProcedure
  .input(spaceMemberInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    requireSpaceOwner(membership);
    if (membership.space.company) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: companyOnlyRule("remove"),
      });
    }
    if (input.userId === membership.space.ownerUserId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The owner can't be removed from their own space.",
      });
    }
    const removed = await db.user.findUnique({
      where: { id: input.userId },
      select: { name: true },
    });
    const result = await db.$transaction([
      db.officeSpaceSeat.deleteMany({
        where: { spaceId: input.spaceId, userId: input.userId },
      }),
      db.officeSpaceMember.deleteMany({
        where: { spaceId: input.spaceId, userId: input.userId },
      }),
    ]);
    if (result[1].count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Not a member." });
    }
    await logSpaceEvent(input.spaceId, {
      userId: ctx.session.user.id,
      kind: "removed",
      label: `${firstName(ctx.session.user.name)} removed ${firstName(removed?.name)}`,
    });
    return { removed: true };
  });
