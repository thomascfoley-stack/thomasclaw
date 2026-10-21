import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { setCompanyIcpFitInput } from "./setCompanyIcpFit.schema";

// Manual ICP fit (0-100, or null to clear). Feeds the "ICP fit only" filter;
// tiers do not depend on it. A CRM sync will later set icpFitSource "crm".
export const setCompanyIcpFit = radarProcedure
  .input(setCompanyIcpFitInput)
  .mutation(async ({ input }) => {
    const res = await db.radarCompany.updateMany({
      where: { id: input.companyId },
      data: {
        icpFit: input.icpFit,
        icpFitSource: "manual",
        icpFitUpdatedAt: new Date(),
      },
    });
    if (res.count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Company not found" });
    }
    scheduleRadarHydraSync();
    return { id: input.companyId, icpFit: input.icpFit };
  });
