import { radarProcedure } from "~/server/api/trpc";
import { ACCOUNT_MARK_LABELS } from "~/server/radar/config";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { markAccounts as markAccountRows } from "~/server/radar/marks";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { markAccountsInput } from "./markAccounts.schema";

// Mark one or many accounts (docs/radar-marks.md): they leave the queue,
// the feed, the brief and Slack for good until the mark is cleared.
export const markAccounts = radarProcedure
  .input(markAccountsInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const result = await markAccountRows({
      companyIds: input.companyIds,
      mark: input.mark,
      note: input.note ?? null,
      source: input.source,
      actor: { userId: me.id, email: me.email },
      crmRefs: input.crmRefs
        ? new Map(Object.entries(input.crmRefs))
        : undefined,
    });
    if (result.marked.length > 0) {
      recordActivityForUser(me.id, {
        kind: "radar",
        title: `Marked ${result.marked.length} Radar account${result.marked.length === 1 ? "" : "s"} ${ACCOUNT_MARK_LABELS[input.mark].label}`,
      });
      scheduleRadarHydraSync();
    }
    return { marked: result.marked.length, skipped: result.skipped };
  });
