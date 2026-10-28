import { radarProcedure } from "~/server/api/trpc";
import { matchAccountsInHubspot } from "~/server/radar/crm-match";
import { TIERS } from "~/server/radar/types";
import { member } from "./query-helpers";

// Which open Radar accounts already exist in the user's own HubSpot (read
// only). Returns matches to confirm; markAccounts does the marking.
export const matchCrmAccounts = radarProcedure.mutation(async ({ ctx }) => {
  const res = await matchAccountsInHubspot(ctx.session.user.id);
  if (res.status !== "ok") return res;
  return {
    ...res,
    matches: res.matches.map((m) => ({ ...m, tier: member(TIERS, m.tier) })),
  };
});
