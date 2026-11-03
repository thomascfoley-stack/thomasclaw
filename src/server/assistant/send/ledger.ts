import "server-only";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";

// The send ledger (`assistant_send`): one row per (instance, Gmail draft).
// It holds ids, hashes, status and timestamps; never email content.

// Longer than any request that could still be holding a claim (the tRPC
// route's maxDuration is 120s, Vercel's hard kill 300s), so a row older than
// this in "sending" belongs to a request that died.
export const SEND_STALE_MS = 6 * 60_000;

export const SEND_NOTICES = {
  unknown:
    "Gmail did not confirm whether this draft was sent. Check your Sent folder in Gmail before doing anything else. It will not be sent again from here.",
  inProgress:
    "This draft is being sent right now. Check back in a minute before trying again.",
  failed:
    "Gmail refused the last attempt, so nothing was sent. You can try again.",
  changed:
    "This draft changed in Gmail since you reviewed it, so nothing was sent. Review the new version, then send it if it's right.",
} as const;

export const sendRowSelect = {
  id: true,
  status: true,
  previewHash: true,
  claimToken: true,
  claimedAt: true,
  sendingAt: true,
  sentAt: true,
  sentMessageId: true,
  error: true,
} satisfies Prisma.AssistantSendSelect;

export type SendRow = Prisma.AssistantSendGetPayload<{
  select: typeof sendRowSelect;
}>;

export async function findSend(
  instanceId: string,
  draftId: string,
): Promise<SendRow | null> {
  return db.assistantSend.findUnique({
    where: { instanceId_draftId: { instanceId, draftId } },
    select: sendRowSelect,
  });
}

// What a ledger row means for the next send:
// - sent: never again; unknown: never again, the user checks Gmail Sent.
// - in_progress: a live request holds the claim.
// - interrupted: a request died after its sendingAt marker, so the call may
//   have happened. Treated as unknown.
// - claimable: no row, a provable failure, or a dead claim that never
//   reached the provider (no marker).
export type SendState =
  | "sent"
  | "unknown"
  | "in_progress"
  | "interrupted"
  | "claimable";

export function sendStateOf(row: SendRow | null, now: Date): SendState {
  if (!row) return "claimable";
  if (row.status === "sent") return "sent";
  if (row.status === "failed") return "claimable";
  if (row.status === "sending") {
    const stale =
      !row.claimedAt ||
      now.getTime() - row.claimedAt.getTime() >= SEND_STALE_MS;
    if (!stale) return "in_progress";
    return row.sendingAt ? "interrupted" : "claimable";
  }
  // "unknown", and anything unrecognised, fails closed.
  return "unknown";
}
