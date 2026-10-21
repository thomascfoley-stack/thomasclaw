import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import {
  DIG_SKIP_REASON_LABELS,
  RADAR_TIER_RULES,
} from "~/server/radar/config";

type AccountLead = RouterOutputs["radar"]["getAccount"]["leads"][number];

// The corroboration look-back (RadarSettings.corroborationWindowDays) is not
// in the getAccount payload yet; callers pass 90 (the default) until Phase 2
// adds it.
export const DEFAULT_CORROBORATION_WINDOW_DAYS = 90;

// The lead's expiry is always ceoActedAt + the tier window (section 4.8):
// say so instead of "watching until", which read as a separate clock.
export function leadExpiryText(expiresAt: Date): string {
  return `Lead expires ${dayjs(expiresAt).format("MMM D")} (${RADAR_TIER_RULES.windowDays} days after the CEO's engagement).`;
}

export function statusLine(
  lead: Pick<
    AccountLead,
    "status" | "competitorName" | "skipReason" | "tierReason" | "expiresAt"
  >,
  windowDays: number = DEFAULT_CORROBORATION_WINDOW_DAYS,
): string {
  switch (lead.status) {
    case "queued":
      return lead.skipReason
        ? DIG_SKIP_REASON_LABELS[lead.skipReason]
        : "Waiting for the next dig";
    case "digging":
      return `Checking ${lead.competitorName}'s reps for engagement here`;
    case "corroborated":
      return lead.tierReason ?? "Confirmed by another rep";
    case "none_found":
      return `No ${lead.competitorName} rep engagement in ${windowDays} days${
        lead.skipReason ? ` (${DIG_SKIP_REASON_LABELS[lead.skipReason]})` : ""
      }. ${leadExpiryText(lead.expiresAt)}`;
    case "expired":
      return `Lead expired ${dayjs(lead.expiresAt).format("MMM D")}.`;
  }
}
