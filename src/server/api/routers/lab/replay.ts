import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { labCollection, runComparison, type LabScope } from "~/server/lab/run";
import type { HydraCorpus } from "~/server/clients/hydradb";
import { requireHydraForLab, visibleComparisons } from "./access";
import { presentRun } from "./present";
import { replayLabComparisonInput } from "./replay.schema";

// Opening a logged comparison runs the pair again against HydraDB as it is
// now: the log keeps numbers, never passages. The captured numbers come back
// alongside, so a change since then is visible.
export const replay = protectedProcedure
  .input(replayLabComparisonInput)
  .query(async ({ ctx, input }) => {
    requireHydraForLab();
    const viewer = ctx.session.user;
    const row = await db.labComparison.findFirst({
      where: { id: input.id, ...visibleComparisons(viewer) },
    });
    if (!row) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That comparison doesn't exist or isn't yours to open.",
      });
    }
    const scope: LabScope = row.scope === "company" ? "company" : "personal";
    // A personal row reads its owner's collection, and only its owner gets
    // here; a company row reads the company brain as the viewer.
    const collection = await labCollection({
      instanceId: row.instanceId,
      userId: viewer.id,
      scope,
    });
    if (!collection) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "The company graph is for company accounts.",
      });
    }
    const corpus: HydraCorpus =
      row.corpus === "memory" || row.corpus === "knowledge"
        ? row.corpus
        : "all";
    let result: Awaited<ReturnType<typeof runComparison>>;
    try {
      result = await runComparison({ collection, query: row.query, corpus });
    } catch (error) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `HydraDB didn't answer: ${error instanceof Error ? error.message : "unknown error"}`,
      });
    }
    return {
      id: row.id,
      query: row.query,
      scope,
      surface: row.surface,
      createdAt: row.createdAt,
      captured: {
        shared: row.shared,
        onlyGraph: row.onlyGraph,
        onlyVector: row.onlyVector,
        paths: row.paths,
        relations: row.relations,
        graphMs: row.graphMs,
        vectorMs: row.vectorMs,
      },
      ...presentRun(result),
    };
  });
