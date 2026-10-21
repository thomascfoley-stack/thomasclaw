import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { loadAccount } from "./account-loader";
import { getAccountInput } from "./getAccount.schema";
import { formatPtLabel, getAsOf } from "./query-helpers";

// One account for the sheet (docs/radar-redesign-plan.md 5.6).
export const getAccount = radarProcedure
  .input(getAccountInput)
  .query(async ({ input }) => {
    const asOf = await getAsOf();
    if (asOf.asOf === null) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No completed scan yet",
      });
    }
    const account = await loadAccount({
      asOf,
      window: input.window,
      companyId: input.companyId,
      now: new Date(),
    });
    if (!account) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Not an account Radar tracks",
      });
    }
    return {
      asOf: asOf.asOf,
      asOfLabel: formatPtLabel(asOf.asOf),
      scanId: asOf.scanId,
      ...account,
    };
  });
