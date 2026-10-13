import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { TIER_SHORT_RULE } from "~/server/radar/config";
import type { Tier } from "~/server/radar/types";
import { getAccountsInput } from "./getAccounts.schema";
import { accountTiersFor, accountWhere, getAsOf } from "./query-helpers";

const PER_TIER = 200;

type AccountRow = {
  id: string;
  name: string;
  linkedinUrl: string | null;
  tier: Tier;
  tierReason: string;
  competitors30d: string[];
  people30d: number;
  signals30d: number;
  lastSignalAt: Date | null;
  icpFit: number | null;
  hasIcpBuyer: boolean;
};

function emptyGroups(): Record<Tier, AccountRow[]> {
  return { super: [], hot: [], warm: [], cooled: [] };
}

function noTruncation(): Record<Tier, boolean> {
  return { super: false, hot: false, warm: false, cooled: false };
}

// Accounts grouped by tier for the window (Cooled only under "all"), newest
// activity first, then ICP fit. 200 per tier; truncated flags the rest.
export const getAccounts = radarProcedure
  .input(getAccountsInput)
  .query(async ({ input }) => {
    const { asOf } = await getAsOf();
    const groups = emptyGroups();
    const truncated = noTruncation();
    if (!asOf) return { asOf: null, groups, truncated };

    const where = accountWhere({
      asOf,
      window: input.window,
      icpOnly: input.icpOnly,
    });
    const tiers = accountTiersFor(input.window);

    const results = await Promise.all(
      tiers.map((tier) =>
        db.radarCompany.findMany({
          where: { ...where, tier },
          orderBy: [
            { lastSignalAt: { sort: "desc", nulls: "last" } },
            { icpFit: { sort: "desc", nulls: "last" } },
            { id: "asc" },
          ],
          take: PER_TIER + 1,
          select: {
            id: true,
            name: true,
            linkedinUrl: true,
            tierReason: true,
            competitors30d: true,
            people30d: true,
            signals30d: true,
            lastSignalAt: true,
            icpFit: true,
            hasIcpBuyer: true,
          },
        }),
      ),
    );

    tiers.forEach((tier, i) => {
      const rows = results[i] ?? [];
      truncated[tier] = rows.length > PER_TIER;
      groups[tier] = rows.slice(0, PER_TIER).map((r) => ({
        id: r.id,
        name: r.name,
        linkedinUrl: r.linkedinUrl,
        tier,
        tierReason: r.tierReason ?? TIER_SHORT_RULE[tier],
        competitors30d: r.competitors30d,
        people30d: r.people30d,
        signals30d: r.signals30d,
        lastSignalAt: r.lastSignalAt,
        icpFit: r.icpFit,
        hasIcpBuyer: r.hasIcpBuyer,
      }));
    });

    return { asOf, groups, truncated };
  });
