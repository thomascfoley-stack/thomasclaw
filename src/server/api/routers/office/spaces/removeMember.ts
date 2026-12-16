import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  requireSpaceMember,
  requireSpaceOwner,
} from "~/server/office/spaces/access";
import { companyOnlyRule } from "~/server/office/spaces/company";
import { revokeInvitesOf } from "~/server/office/spaces/invites";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { spaceMemberInput } from "./member.schema";

// Owner only. The member's seats go with them (their bots leave the floor
// and stop flowing into memory); what they already shared stays until the
// owner deletes it. No open invite link lets them back in.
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
      select: { id: true, name: true, email: true },
    });
    await db.$transaction(async (tx) => {
      if (removed) await revokeInvitesOf(tx, input.spaceId, removed);
      const theirs = { spaceId: input.spaceId, userId: input.userId };
      await tx.officeSpaceSeat.deleteMany({ where: theirs });
      const { count } = await tx.officeSpaceMember.deleteMany({
        where: theirs,
      });
      if (count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Not a member." });
      }
    });
    await logSpaceEvent(input.spaceId, {
      userId: ctx.session.user.id,
      kind: "removed",
      label: `${firstName(ctx.session.user.name)} removed ${firstName(removed?.name)}`,
    });
    return { removed: true };
  });
