import "server-only";
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import { db } from "~/server/clients/db";
import { providerEnvelope } from "../brief/provider.schema";
import { createProviderBudget } from "../provider-budget";
import { gmailSentUrl } from "./draft-content";
import { readDraft } from "./draft-preview";
import { classifyRefusal, classifyThrown, type Delivery } from "./delivery";
import { connectGmail } from "./gmail-connection";
import {
  findSend,
  SEND_NOTICES,
  SEND_STALE_MS,
  sendStateOf,
  type SendRow,
} from "./ledger";
import {
  gmailSentMessage,
  type SendDraftInput,
  type SendDraftOutput,
} from "./send.schema";

// The only module in the Assistant that can send mail (draft/no-send-path
// test pins this). It is reached only from the user's own tap on Send
// (`assistant.send.sendDraft`), never from an agent: the Assistant thread's
// tool guard still blocks every send slug.
//
// Radar's publish protocol on one ledger row: re-read the draft and compare
// the preview hash, claim the row conditionally, write a durable sendingAt
// marker right before the one provider call, then record sent, failed
// (provably not sent; the user may try again) or unknown (may have gone
// out; never retried by anything).
const sendSlugs = z.enum([
  "GMAIL_GET_PROFILE",
  "GMAIL_GET_DRAFT",
  "GMAIL_SEND_DRAFT",
]);

// How long the send call may take before its outcome is unknown. Reads get
// 60s on top; together they stay inside the tRPC route's 120s.
export const SEND_CALL_MS = 30_000;

function unknownOutcome(): SendDraftOutput {
  return {
    outcome: "unknown",
    notice: SEND_NOTICES.unknown,
    url: gmailSentUrl(null, null),
  };
}

// Claims the (instance, draft) row for this request, or says it couldn't.
// New rows rely on the unique key; a failed row or a dead claim that never
// reached the provider is reclaimed only if it is still in that state.
async function claim(
  row: SendRow | null,
  a: {
    instanceId: string;
    userId: string;
    draftId: string;
    previewHash: string;
    threadId: string | null;
    token: string;
    now: Date;
  },
): Promise<boolean> {
  const fresh = {
    status: "sending",
    claimToken: a.token,
    claimedAt: a.now,
    sendingAt: null,
    previewHash: a.previewHash,
    threadId: a.threadId,
    error: null,
  };
  if (!row) {
    const created = await db.assistantSend.createMany({
      data: [
        {
          ...fresh,
          instanceId: a.instanceId,
          userId: a.userId,
          draftId: a.draftId,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
  const where =
    row.status === "failed"
      ? { id: row.id, status: "failed" }
      : {
          id: row.id,
          status: "sending",
          sendingAt: null,
          claimedAt: { lt: new Date(a.now.getTime() - SEND_STALE_MS) },
        };
  const claimed = await db.assistantSend.updateMany({
    where,
    data: { ...fresh, attempts: { increment: 1 } },
  });
  return claimed.count === 1;
}

export async function sendAssistantDraft(
  userId: string,
  input: SendDraftInput,
  now = new Date(),
): Promise<SendDraftOutput> {
  const context = await getComposioForUser(userId);
  const { instanceId } = context;
  const { draftId } = input;

  // 1. The ledger first: a draft that was sent, may have been sent, or is
  //    being sent right now is never sent again.
  const row = await findSend(instanceId, draftId);
  const state = sendStateOf(row, now);
  if (row && state === "sent") {
    return {
      outcome: "sent",
      sentAt: (row.sentAt ?? now).toISOString(),
      url: gmailSentUrl(null, row.sentMessageId),
      alreadySent: true,
    };
  }
  if (row && state === "interrupted") {
    await db.assistantSend.updateMany({
      where: { id: row.id, status: "sending", claimToken: row.claimToken },
      data: { status: "unknown", error: "interrupted" },
    });
    return unknownOutcome();
  }
  if (state === "unknown") return unknownOutcome();
  if (state === "in_progress") {
    return { outcome: "in_progress", notice: SEND_NOTICES.inProgress };
  }

  // 2. Re-read the draft as the user: the hash of what they saw is the
  //    approval contract.
  const gmail = await connectGmail(
    context,
    createProviderBudget(60_000, 15_000),
    sendSlugs,
  );
  const read = await readDraft(
    gmail,
    draftId,
    row?.status === "failed" ? SEND_NOTICES.failed : null,
  );
  if (read.view.previewHash !== input.previewHash) {
    return {
      outcome: "changed",
      notice: SEND_NOTICES.changed,
      view: read.view,
    };
  }
  if (read.view.preview.blocked) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: read.view.preview.blocked.notice,
    });
  }

  // 3. Conditional claim.
  const token = randomUUID();
  const claimed = await claim(row, {
    instanceId,
    userId,
    draftId,
    previewHash: input.previewHash,
    threadId: read.threadId,
    token,
    now,
  });
  if (!claimed) {
    return { outcome: "in_progress", notice: SEND_NOTICES.inProgress };
  }
  const mine = { instanceId, draftId, claimToken: token };

  // 4. Durable marker immediately before the call. Losing it means another
  //    request took the row over, so this one does not send.
  const marked = await db.assistantSend.updateMany({
    where: { ...mine, sendingAt: null },
    data: { sendingAt: new Date() },
  });
  if (marked.count === 0) {
    return { outcome: "in_progress", notice: SEND_NOTICES.inProgress };
  }

  // 5. Exactly one provider call, with its own wait budget so a slow read
  //    can't leave it no time to start. Its outcome is recorded, never
  //    retried.
  let delivery: Delivery;
  let code: string;
  try {
    const response = await gmail.execute(
      "GMAIL_SEND_DRAFT",
      { user_id: "me", draft_id: draftId },
      createProviderBudget(SEND_CALL_MS, SEND_CALL_MS),
    );
    if (response.successful) {
      const sent = providerEnvelope(gmailSentMessage).safeParse(response.data);
      const sentMessageId = sent.data?.id ?? null;
      const sentAt = new Date();
      try {
        await db.assistantSend.updateMany({
          where: mine,
          data: {
            status: "sent",
            sentAt,
            sentMessageId,
            threadId: sent.data?.threadId ?? read.threadId,
            error: null,
          },
        });
      } catch (error) {
        // Gmail sent it; the row stays "sending" with its marker and turns
        // unknown once stale, so it can never be sent again from here.
        console.error(
          `[assistant-send] sent draft ${draftId} but couldn't record it: ${error instanceof Error ? error.name : "error"}`,
        );
      }
      return {
        outcome: "sent",
        sentAt: sentAt.toISOString(),
        url: gmailSentUrl(read.own, sentMessageId),
        alreadySent: false,
      };
    }
    delivery = classifyRefusal(response.error);
    code = delivery === "not_sent" ? "gmail_refused" : "gmail_unconfirmed";
  } catch (error) {
    delivery = error instanceof Error ? classifyThrown(error) : "unknown";
    code =
      error instanceof Error
        ? `${delivery === "not_sent" ? "refused" : "unconfirmed"}:${error.name}`
        : "unconfirmed";
  }

  // A failure is offered for retry only once the ledger says so; otherwise
  // the row keeps its marker and is treated as unknown.
  const recorded = await db.assistantSend
    .updateMany({
      where: mine,
      data: {
        status: delivery === "not_sent" ? "failed" : "unknown",
        error: code.slice(0, 120),
      },
    })
    .then((result) => result.count === 1)
    .catch(() => false);
  return delivery === "not_sent" && recorded
    ? { outcome: "failed", notice: SEND_NOTICES.failed }
    : unknownOutcome();
}
