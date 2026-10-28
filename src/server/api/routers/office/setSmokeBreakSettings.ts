import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "~/server/api/routers/trustclaw/activity-memory";
import { syncSmokeBreakJob } from "~/server/office/smoke-break/job";
import { setSmokeBreakSettingsInput } from "./setSmokeBreakSettings.schema";

export const setSmokeBreakSettings = protectedProcedure
  .input(setSmokeBreakSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const updated = await db.composioClawInstance.update({
      where: { id: instance.id },
      data: {
        ...(input.enabled !== undefined
          ? { smokeBreakEnabled: input.enabled }
          : {}),
        ...(input.email !== undefined ? { smokeBreakEmail: input.email } : {}),
      },
      select: { smokeBreakEnabled: true, smokeBreakEmail: true },
    });
    await syncSmokeBreakJob(instance.id, updated.smokeBreakEnabled);
    recordActivity(instance.id, {
      kind: "schedule",
      title: `Smoke break ${updated.smokeBreakEnabled ? "on" : "off"}, morning email ${updated.smokeBreakEmail ? "on" : "off"}`,
      key: "office_smoke_break",
    });
    return {
      enabled: updated.smokeBreakEnabled,
      email: updated.smokeBreakEmail,
    };
  });
