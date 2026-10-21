import "server-only";
import { env } from "~/env";

export function canUseAssistantBrief(
  user: { email: string; emailVerified: boolean } | null | undefined,
): boolean {
  if (env.ASSISTANT_BRIEF_ENABLED !== "true" || !user?.emailVerified) {
    return false;
  }
  const allowed = (env.ASSISTANT_BRIEF_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return (
    allowed.length === 0 || allowed.includes(user.email.trim().toLowerCase())
  );
}

// The draft write needs the brief gate AND its own default-off flag, so
// merging the code never enables a write by itself.
export function canUseAssistantDrafts(
  user: { email: string; emailVerified: boolean } | null | undefined,
): boolean {
  return env.ASSISTANT_DRAFTS_ENABLED === "true" && canUseAssistantBrief(user);
}
