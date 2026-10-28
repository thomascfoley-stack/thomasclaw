import { zodSchema } from "ai";
import type { Tool } from "ai";
import { ACCOUNT_MARK_LABELS } from "~/server/radar/config";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { markAccounts, unmarkAccount } from "~/server/radar/marks";
import { recordActivityForUser } from "../../../activity-memory";
import type { RadarToolActor } from "./actor";
import {
  radarMarkAccountSchema,
  type RadarMarkAccountInput,
} from "./radar-mark-account.schema";

// Mark Radar accounts the team already handled (docs/radar-marks.md), or
// clear a mark. Marked accounts leave the queue, the feed and Slack for good.
export function createRadarMarkAccountTool(
  actor: RadarToolActor,
): Tool<RadarMarkAccountInput, Record<string, unknown>> {
  return {
    description:
      "Mark Radar accounts the team already handled so they never show in the queue, the feed or Slack again: in_crm (already in the CRM), acted_on (already reached out), customer, not_a_fit. Use clear to bring an account back. Only mark accounts the user named or confirmed.",
    inputSchema: zodSchema(radarMarkAccountSchema),
    execute: async ({ companyIds, mark, note }) => {
      const who = { userId: actor.userId, email: actor.email };
      if (mark === "clear") {
        let cleared = 0;
        for (const companyId of companyIds) {
          const res = await unmarkAccount({ companyId, actor: who });
          if (res.ok && res.was) cleared += 1;
        }
        if (cleared > 0) scheduleRadarHydraSync();
        return { cleared };
      }
      const res = await markAccounts({
        companyIds,
        mark,
        note: note ?? null,
        source: "agent",
        actor: who,
      });
      if (res.marked.length > 0) {
        recordActivityForUser(actor.userId, {
          kind: "radar",
          title: `Marked ${res.marked.length} Radar account${res.marked.length === 1 ? "" : "s"} ${ACCOUNT_MARK_LABELS[mark].label} (via chat)`,
        });
        scheduleRadarHydraSync();
      }
      return { marked: res.marked.length, notFound: res.skipped };
    },
  };
}
