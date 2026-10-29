import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { syncSpaceSmokeBreakJob } from "~/server/office/spaces/smoke-break-job";
import { createSpaceInput } from "./create.schema";

// A new invite-only space with its creator as owner and first member. Its
// nightly smoke break is scheduled at once.
export const create = protectedProcedure
  .input(createSpaceInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const space = await db.officeSpace.create({
      data: {
        name: input.name,
        ownerUserId: userId,
        members: { create: { userId, role: "owner" } },
      },
      select: { id: true, name: true },
    });
    await logSpaceEvent(space.id, {
      userId,
      kind: "created",
      label: `${firstName(ctx.session.user.name)} created the space`,
    });
    await syncSpaceSmokeBreakJob(space.id, true).catch((error: Error) => {
      console.error(
        `[spaces] couldn't schedule the smoke break for ${space.id}: ${error.message}`,
      );
    });
    recordActivityForUser(userId, {
      kind: "space",
      title: `Created the ${space.name} space`,
      key: `space_${space.id}`,
    });
    return space;
  });
