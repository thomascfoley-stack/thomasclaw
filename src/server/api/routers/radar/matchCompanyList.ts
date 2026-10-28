import { radarProcedure } from "~/server/api/trpc";
import { matchCompanyList as matchList } from "~/server/radar/marks";
import { member } from "./query-helpers";
import { matchCompanyListInput } from "./matchCompanyList.schema";
import { ACCOUNT_MARKS } from "~/server/radar/config";
import { TIERS } from "~/server/radar/types";

// Preview of a pasted CRM export: which Radar accounts it names. Nothing is
// marked until the user confirms with markAccounts.
export const matchCompanyList = radarProcedure
  .input(matchCompanyListInput)
  .mutation(async ({ input }) => {
    const res = await matchList(input.text);
    return {
      matches: res.matches.map((m) => ({
        ...m,
        tier: member(TIERS, m.tier),
        markedAs: member(ACCOUNT_MARKS, m.markedAs),
      })),
      unmatched: res.unmatched,
    };
  });
