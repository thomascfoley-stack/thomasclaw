import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { visibleComparisons } from "./access";
import { listLabComparisonsInput } from "./list.schema";

const OUTCOME_WHERE = {
  graph_more: { onlyGraph: { gt: 0 }, onlyVector: 0 },
  vector_more: { onlyGraph: 0, onlyVector: { gt: 0 } },
  different: { onlyGraph: { gt: 0 }, onlyVector: { gt: 0 } },
  same: { onlyGraph: 0, onlyVector: 0 },
} as const;

// The log, newest first: the viewer's own comparisons, and the company
// graph's for employees.
export const list = protectedProcedure
  .input(listLabComparisonsInput)
  .query(async ({ ctx, input }) => {
    const rows = await db.labComparison.findMany({
      where: {
        AND: [
          visibleComparisons(ctx.session.user),
          input.outcome ? OUTCOME_WHERE[input.outcome] : {},
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        userId: true,
        scope: true,
        surface: true,
        query: true,
        shared: true,
        onlyGraph: true,
        onlyVector: true,
        paths: true,
        maxHops: true,
        relations: true,
        graphMs: true,
        vectorMs: true,
        createdAt: true,
      },
    });
    const page = rows.slice(0, input.limit);
    return {
      items: page.map(({ userId, ...row }) => ({
        ...row,
        mine: userId === ctx.session.user.id,
      })),
      nextCursor: rows.length > input.limit ? (page.at(-1)?.id ?? null) : null,
    };
  });
