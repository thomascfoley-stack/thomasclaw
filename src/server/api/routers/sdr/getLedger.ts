import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getLedgerInput } from "./getLedger.schema";

// The content-free ledger, newest first: ids, codes and dates only.
export const getLedger = sdrProcedure.input(getLedgerInput).query(async ({ input }) => {
  const rows = await db.sdrLedger.findMany({
    where: input.kind ? { kind: input.kind } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      key: true,
      kind: true,
      lane: true,
      runId: true,
      status: true,
      ptDate: true,
      contactId: true,
      accountId: true,
      campaignId: true,
      sequenceId: true,
      issueId: true,
      stage: true,
      reasonCode: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  const items = rows.slice(0, input.limit);
  return {
    items,
    nextCursor: rows.length > input.limit ? (items[items.length - 1]?.id ?? null) : null,
  };
});
