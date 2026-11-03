import "server-only";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { isCompanyMember } from "~/server/company/access";
import { ASSISTANT_CONVERSATION_KIND } from "~/server/assistant/thread/conversation";

type AssistantUser = { email: string; emailVerified: boolean };

export const ASSISTANT_NOT_ENABLED_MESSAGE =
  "The Assistant is not enabled for this account.";

// ASSISTANT_BRIEF_ENABLED is the master switch. Behind it: every employee
// (isCompanyMember), then the exact-email allow-list, where an empty list
// means every verified user.
export function canUseAssistantBrief(
  user: AssistantUser | null | undefined,
): boolean {
  if (env.ASSISTANT_BRIEF_ENABLED !== "true" || !user?.emailVerified) {
    return false;
  }
  if (isCompanyMember(user)) return true;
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
  user: AssistantUser | null | undefined,
): boolean {
  return env.ASSISTANT_DRAFTS_ENABLED === "true" && canUseAssistantBrief(user);
}

// For paths that start Assistant work with only a user id (the daily brief
// job, channel and chat runs). Decided on the user's current row every time,
// so turning the flag off or removing someone stops runs already scheduled.
export async function canUserIdUseAssistant(userId: string): Promise<boolean> {
  if (env.ASSISTANT_BRIEF_ENABLED !== "true") return false;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  return canUseAssistantBrief(user);
}

// A run in the Assistant thread for someone the gate no longer lets in.
// Ordinary conversations are never refused here.
export async function isAssistantThreadRefused(
  conversationKind: string,
  userId: string,
): Promise<boolean> {
  return (
    conversationKind === ASSISTANT_CONVERSATION_KIND &&
    !(await canUserIdUseAssistant(userId))
  );
}

// The Send button on drafts: its own default-off flag on top of the drafts
// gate (and so the brief gate). Only the user's tap sends; the agent can't.
export function canUseAssistantSends(
  user: AssistantUser | null | undefined,
): boolean {
  return env.ASSISTANT_SENDS_ENABLED === "true" && canUseAssistantDrafts(user);
}
