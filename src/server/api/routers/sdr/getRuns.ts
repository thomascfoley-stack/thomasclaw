import type { Prisma } from "~/generated/prisma/client";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getRunsInput } from "./getRuns.schema";

// Run reports, newest first. The status shown is the one finalize wrote;
// sdr_run's CHECK constraint keeps a failed or blocked run from reading as
// succeeded.
export const getRuns = sdrProcedure.input(getRunsInput).query(async ({ input }) => {
  const rows = await db.sdrRun.findMany({
    where: input.lane ? { lane: input.lane } : {},
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      lane: true,
      trigger: true,
      mode: true,
      status: true,
      blockedReason: true,
      error: true,
      counts: true,
      lines: true,
      limitOverride: true,
      tokenBudget: true,
      inputTokens: true,
      outputTokens: true,
      startedByEmail: true,
      startedAt: true,
      finishedAt: true,
    },
  });
  const items = rows.slice(0, input.limit).map((r) => ({
    ...r,
    counts: countsOf(r.counts),
  }));
  return {
    items,
    nextCursor: rows.length > input.limit ? (items[items.length - 1]?.id ?? null) : null,
  };
});

function countsOf(value: Prisma.JsonValue): Record<string, number> {
  const out: Record<string, number> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "number") out[k] = v;
  }
  return out;
}
