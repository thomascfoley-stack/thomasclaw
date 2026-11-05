import { Prisma } from "~/generated/prisma/client";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getSdrSettings } from "~/server/sdr/settings";
import { updateSettingsInput } from "./updateSettings.schema";

export const updateSettings = sdrProcedure
  .input(updateSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const by = ctx.session.user.email;
    await getSdrSettings();
    const { reservedCompanies, competitorCompanies, emailRamp, ...ids } = input;
    // A campaign id pasted by hand has no name until it is picked from the
    // Campaigns tab again.
    await db.sdrSettings.update({
      where: { id: "singleton" },
      data: {
        ...ids,
        ...(ids.emailCampaignId !== undefined
          ? { emailCampaignName: null }
          : {}),
        ...(ids.linkedinCampaignId !== undefined
          ? { linkedinCampaignName: null }
          : {}),
        ...(reservedCompanies
          ? { reservedCompanies: [...new Set(reservedCompanies)] }
          : {}),
        ...(competitorCompanies
          ? { competitorCompanies: [...new Set(competitorCompanies)] }
          : {}),
        ...(emailRamp !== undefined
          ? { emailRamp: emailRamp ?? Prisma.DbNull }
          : {}),
        updatedByEmail: by,
      },
    });
    return { ok: true };
  });
