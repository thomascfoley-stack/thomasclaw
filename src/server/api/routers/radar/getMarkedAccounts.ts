import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { ACCOUNT_MARKS, MARK_SOURCES } from "~/server/radar/config";
import { TIERS } from "~/server/radar/types";
import { getMarkedAccountsInput } from "./getMarkedAccounts.schema";
import { member } from "./query-helpers";

// The marked accounts, newest mark first, with counts per mark: the
// "Marked" sheet where marks are reviewed and cleared.
export const getMarkedAccounts = radarProcedure
  .input(getMarkedAccountsInput)
  .query(async ({ input }) => {
    const [rows, grouped] = await Promise.all([
      db.radarCompany.findMany({
        where: {
          markedAs: input.mark ?? { not: null },
          excludedAs: null,
          ...(input.search
            ? { name: { contains: input.search, mode: "insensitive" } }
            : {}),
        },
        orderBy: [{ markedAt: "desc" }, { id: "asc" }],
        take: input.limit + 1,
        select: {
          id: true,
          name: true,
          tier: true,
          lastSignalAt: true,
          markedAs: true,
          markedAt: true,
          markedByEmail: true,
          markNote: true,
          markSource: true,
          crmRef: true,
        },
      }),
      db.radarCompany.groupBy({
        by: ["markedAs"],
        where: { markedAs: { not: null }, excludedAs: null },
        _count: { _all: true },
      }),
    ]);
    const counts = Object.fromEntries(
      ACCOUNT_MARKS.map((m) => [
        m,
        grouped.find((g) => g.markedAs === m)?._count._all ?? 0,
      ]),
    ) as Record<(typeof ACCOUNT_MARKS)[number], number>;
    return {
      counts,
      total: Object.values(counts).reduce((n, c) => n + c, 0),
      truncated: rows.length > input.limit,
      items: rows.slice(0, input.limit).map((r) => ({
        id: r.id,
        name: r.name,
        tier: member(TIERS, r.tier),
        lastSignalAt: r.lastSignalAt,
        mark: member(ACCOUNT_MARKS, r.markedAs) ?? "acted_on",
        markedAt: r.markedAt,
        markedByEmail: r.markedByEmail,
        note: r.markNote,
        source: member(MARK_SOURCES, r.markSource),
        crmRef: r.crmRef,
      })),
    };
  });
