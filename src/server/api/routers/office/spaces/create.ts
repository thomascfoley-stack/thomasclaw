import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { createSpaceInput } from "./create.schema";

// Each space has its own room for files, out of the one the whole site shares.
const MAX_OWN_SPACES = 5;

// A new invite-only space with its creator as owner and first member.
export const create = protectedProcedure
  .input(createSpaceInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const space = await db.$transaction(async (tx) => {
      // One after the other for each person, or several at once all count four.
      await tx.$executeRaw`
        SELECT 1 FROM "user" WHERE id = ${userId} FOR NO KEY UPDATE
      `;
      const owned = await tx.officeSpace.count({
        where: { ownerUserId: userId, company: false },
      });
      if (owned >= MAX_OWN_SPACES) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `One person can own at most ${MAX_OWN_SPACES} spaces.`,
        });
      }
      return tx.officeSpace.create({
        data: {
          name: input.name,
          ownerUserId: userId,
          // The nightly break runs on the owner's own key, so they turn it on.
          smokeBreakEnabled: false,
          members: { create: { userId, role: "owner" } },
        },
        select: { id: true, name: true },
      });
    });
    await logSpaceEvent(space.id, {
      userId,
      kind: "created",
      label: `${firstName(ctx.session.user.name)} created the space`,
    });
    recordActivityForUser(userId, {
      kind: "space",
      title: `Created the ${space.name} space`,
      key: `space_${space.id}`,
    });
    return space;
  });
