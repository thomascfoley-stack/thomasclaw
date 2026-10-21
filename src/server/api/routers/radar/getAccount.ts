import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { runIsFresh } from "~/server/api/routers/trustclaw/agent/run-registry";
import { db } from "~/server/clients/db";
import { radarConversationTitle } from "~/server/radar/outreach-prompt";
import { loadAccount } from "./account-loader";
import { getAccountInput } from "./getAccount.schema";
import { formatPtLabel, getAsOf } from "./query-helpers";

// One account for the sheet (docs/radar-redesign-plan.md 5.6).
export const getAccount = radarProcedure
  .input(getAccountInput)
  .query(async ({ ctx, input }) => {
    const asOf = await getAsOf();
    if (asOf.asOf === null) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No completed scan yet",
      });
    }
    const account = await loadAccount({
      asOf,
      window: input.window,
      companyId: input.companyId,
      now: new Date(),
    });
    if (!account) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Not an account Radar tracks",
      });
    }
    // The caller's own drafting conversation for this account, if any
    // (docs/radar-redesign-plan.md 6.4): the sheet polls while a run is live.
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    const conversation = instance
      ? await db.conversation.findFirst({
          where: {
            instanceId: instance.id,
            title: radarConversationTitle(account.company.name),
          },
          select: { id: true, activeRunStartedAt: true },
        })
      : null;
    return {
      asOf: asOf.asOf,
      asOfLabel: formatPtLabel(asOf.asOf),
      scanId: asOf.scanId,
      ...account,
      drafting: {
        conversationId: conversation?.id ?? null,
        active: runIsFresh(conversation?.activeRunStartedAt ?? null),
        hasAssistant: instance !== null,
      },
    };
  });
