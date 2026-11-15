import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { isCompanyMember } from "~/server/company/access";
import { median } from "~/server/lab/compare";
import { labSampleRate } from "~/server/lab/sample";

const LATENCY_SAMPLE = 500;

// The room's totals, over every comparison in the workspace. Numbers only,
// so they can count other people's queries without showing them.
export const getSummary = protectedProcedure.query(async ({ ctx }) => {
  const [total, mine, graphMore, vectorMore, different, sums, recent] =
    await Promise.all([
      db.labComparison.count(),
      db.labComparison.count({ where: { userId: ctx.session.user.id } }),
      db.labComparison.count({
        where: { onlyGraph: { gt: 0 }, onlyVector: 0 },
      }),
      db.labComparison.count({
        where: { onlyGraph: 0, onlyVector: { gt: 0 } },
      }),
      db.labComparison.count({
        where: { onlyGraph: { gt: 0 }, onlyVector: { gt: 0 } },
      }),
      db.labComparison.aggregate({
        _sum: {
          onlyGraph: true,
          onlyVector: true,
          paths: true,
          relations: true,
          entities: true,
        },
      }),
      db.labComparison.findMany({
        orderBy: { createdAt: "desc" },
        take: LATENCY_SAMPLE,
        select: { graphMs: true, vectorMs: true },
      }),
    ]);
  return {
    configured: isHydraConfigured(),
    canUseCompany: isCompanyMember(ctx.session.user),
    sampleRate: labSampleRate(),
    total,
    mine,
    outcomes: {
      graphMore,
      vectorMore,
      different,
      same: total - graphMore - vectorMore - different,
    },
    sums: {
      onlyGraph: sums._sum.onlyGraph ?? 0,
      onlyVector: sums._sum.onlyVector ?? 0,
      paths: sums._sum.paths ?? 0,
      relations: sums._sum.relations ?? 0,
      entities: sums._sum.entities ?? 0,
    },
    medianMs: {
      graph: median(recent.map((r) => r.graphMs)),
      vector: median(recent.map((r) => r.vectorMs)),
    },
  };
});
