import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  requireFreeTimeOwner,
  requireSpaceMember,
} from "~/server/office/spaces/access";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { syncSpaceSmokeBreakJob } from "~/server/office/spaces/smoke-break-job";
import { setSpaceSettingsInput } from "./setSettings.schema";

export const setSettings = protectedProcedure
  .input(setSpaceSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const membership = await requireSpaceMember(userId, input.spaceId);
    if (input.smokeBreakEnabled !== undefined) {
      await requireFreeTimeOwner(membership);
      await db.officeSpace.update({
        where: { id: input.spaceId },
        data: { smokeBreakEnabled: input.smokeBreakEnabled },
      });
      await syncSpaceSmokeBreakJob(input.spaceId, input.smokeBreakEnabled);
      await logSpaceEvent(input.spaceId, {
        userId,
        kind: "settings",
        label: `${firstName(ctx.session.user.name)} turned the smoke break ${input.smokeBreakEnabled ? "on" : "off"}`,
      });
    }
    if (input.emailIdeas !== undefined) {
      await db.officeSpaceMember.update({
        where: { spaceId_userId: { spaceId: input.spaceId, userId } },
        data: { emailIdeas: input.emailIdeas },
      });
    }
    return {
      smokeBreakEnabled:
        input.smokeBreakEnabled ?? membership.space.smokeBreakEnabled,
      emailIdeas: input.emailIdeas ?? membership.emailIdeas,
    };
  });
