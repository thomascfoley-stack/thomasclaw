import "server-only";
import { env } from "~/env";
import { isCompanyMember } from "~/server/company/access";
import type { RadarUserLike } from "~/server/radar/access";

export const SENDS_NOT_ENABLED_MESSAGE =
  "Sending drafts from the app is not enabled for this account.";

// The Send button on Gmail drafts: default-off flag plus a company account.
// Only the user's tap sends through this path, after a preview.
export function canUseDraftSends(
  user: RadarUserLike | null | undefined,
): boolean {
  return env.ASSISTANT_SENDS_ENABLED === "true" && isCompanyMember(user);
}
