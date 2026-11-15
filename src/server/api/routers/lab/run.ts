import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import {
  labCollection,
  recordComparison,
  runComparison,
} from "~/server/lab/run";
import { requireHydraForLab, requireInstance } from "./access";
import { presentRun } from "./present";
import { runLabComparisonInput } from "./run.schema";

// "Run a comparison": one question, both ways, now. The numbers are kept;
// the passages go back to the room and nowhere else.
export const run = protectedProcedure
  .input(runLabComparisonInput)
  .mutation(async ({ ctx, input }) => {
    requireHydraForLab();
    const userId = ctx.session.user.id;
    const instanceId = await requireInstance(userId);
    const collection = await labCollection({
      instanceId,
      userId,
      scope: input.scope,
    });
    if (!collection) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "The company graph is for company accounts.",
      });
    }
    const corpus = input.scope === "company" ? "knowledge" : "all";
    let result: Awaited<ReturnType<typeof runComparison>>;
    try {
      result = await runComparison({ collection, query: input.query, corpus });
    } catch (error) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `HydraDB didn't answer: ${error instanceof Error ? error.message : "unknown error"}`,
      });
    }
    const row = await recordComparison({
      instanceId,
      userId,
      scope: input.scope,
      surface: "manual",
      corpus,
      query: input.query,
      metrics: result.metrics,
    });
    return {
      id: row.id,
      query: input.query,
      scope: input.scope,
      createdAt: row.createdAt,
      ...presentRun(result),
    };
  });
