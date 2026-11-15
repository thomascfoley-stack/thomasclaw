import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";

const CHART_ROWS = 400;

// The points for the room's chart: the latest comparisons across the
// workspace, as numbers only (no question, no owner), so it can plot
// everyone's without showing anyone's.
export const getChart = protectedProcedure.query(async () => {
  const rows = await db.labComparison.findMany({
    orderBy: { createdAt: "desc" },
    take: CHART_ROWS,
    select: {
      id: true,
      graphMs: true,
      vectorMs: true,
      graphPassages: true,
      vectorPassages: true,
      relations: true,
      paths: true,
    },
  });
  return { rows };
});
