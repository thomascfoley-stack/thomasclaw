import "server-only";
import { isCompanyMember } from "~/server/company/access";
import type { RadarUserLike } from "~/server/radar/access";

export const SOURCES_NOT_ENABLED_MESSAGE =
  "Connected sources are for company accounts.";

// Connected sources (Gmail, Calendar, Slack, Fireflies, HubSpot ingestion)
// are an employee feature: a verified company account, checked on the
// user's current row every time, so someone who leaves stops syncing.
export function canUseSources(user: RadarUserLike | null | undefined): boolean {
  return isCompanyMember(user);
}
