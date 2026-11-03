import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getSdrLanes, getSdrSettings } from "~/server/sdr/settings";
import { updateSettingsInput } from "./updateSettings.schema";

export const updateSettings = sdrProcedure
  .input(updateSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const by = ctx.session.user.email;
    await getSdrSettings();
    const { tokenBudgets, reservedCompanies, ...ids } = input;
    await db.sdrSettings.update({
      where: { id: "singleton" },
      data: {
        ...ids,
        ...(reservedCompanies
          ? { reservedCompanies: [...new Set(reservedCompanies)] }
          : {}),
        updatedByEmail: by,
      },
    });
    if (tokenBudgets && tokenBudgets.length > 0) {
      await getSdrLanes();
      for (const b of tokenBudgets) {
        await db.sdrLane.update({
          where: { lane: b.lane },
          data: { tokenBudget: b.tokenBudget, updatedByEmail: by },
        });
      }
    }
    return { ok: true };
  });
