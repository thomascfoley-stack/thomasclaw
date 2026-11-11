import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import {
  gmailProfile,
  providerEnvelope,
} from "~/server/clients/composio-provider.schema";
import { createProviderBudget } from "~/server/clients/provider-budget";
import {
  gmailDraftsUrl,
  gmailSentUrl,
  previewHashOf,
  readDraftContent,
} from "./draft-content";
import { connectGmail, type GmailConnection } from "./gmail-connection";
import { findSend, SEND_NOTICES, sendStateOf } from "./ledger";
import {
  type DraftSendView,
  gmailDraftFull,
  type ReadyDraftView,
} from "./send.schema";

// Reads only: the user's mailbox address and the draft itself, in `full`
// format so the body can be shown.
const previewSlugs = z.enum(["GMAIL_GET_PROFILE", "GMAIL_GET_DRAFT"]);
export type DraftReadSlug = z.infer<typeof previewSlugs>;

function notFound(text: string | null): boolean {
  return /not ?found|\b404\b/i.test(text ?? "");
}

export type ReadDraft = {
  view: ReadyDraftView;
  own: string | null;
  threadId: string | null;
};

// Reads the draft as the user and builds the preview and its hash. Shared by
// the preview and the send, which re-reads right before it claims.
export async function readDraft(
  gmail: GmailConnection<DraftReadSlug>,
  draftId: string,
  lastFailure: string | null,
): Promise<ReadDraft> {
  const [profile, draft] = await Promise.allSettled([
    gmail.execute("GMAIL_GET_PROFILE", { user_id: "me" }),
    gmail.execute("GMAIL_GET_DRAFT", {
      user_id: "me",
      draft_id: draftId,
      format: "full",
    }),
  ]);
  const own =
    profile.status === "fulfilled" && profile.value.successful
      ? (providerEnvelope(gmailProfile).safeParse(profile.value.data).data
          ?.emailAddress ?? null)
      : null;
  if (draft.status === "rejected") {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "The draft could not be read from Gmail. Nothing was sent.",
    });
  }
  if (!draft.value.successful) {
    throw notFound(draft.value.error)
      ? new TRPCError({
          code: "NOT_FOUND",
          message:
            "This draft is no longer in Gmail. It may have been sent or deleted there.",
        })
      : new TRPCError({
          code: "BAD_GATEWAY",
          message: "The draft could not be read from Gmail. Nothing was sent.",
        });
  }
  const parsed = providerEnvelope(gmailDraftFull).safeParse(draft.value.data);
  if (!parsed.success) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "Gmail returned this draft in a form the app can't preview. Open it in Gmail to send it.",
    });
  }
  if (parsed.data.id !== draftId) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Gmail returned a different draft. Nothing was sent.",
    });
  }
  const content = readDraftContent(parsed.data, own);
  return {
    view: {
      state: "ready",
      preview: {
        ...content.preview,
        draftUrl: gmailDraftsUrl(own, content.messageId),
      },
      previewHash: previewHashOf(content.preview),
      lastFailure,
    },
    own,
    threadId: content.threadId,
  };
}

// The Send dialog's view of one draft: the ledger decides first (a sent,
// sending or unknown draft is never read again for sending), then the draft
// is read live from Gmail. Nothing is stored.
export async function getDraftSendView(
  userId: string,
  draftId: string,
  now = new Date(),
): Promise<DraftSendView> {
  const context = await getComposioForUser(userId);
  const row = await findSend(context.instanceId, draftId);
  const state = sendStateOf(row, now);
  if (row && state === "sent") {
    return {
      state: "sent",
      sentAt: (row.sentAt ?? row.claimedAt ?? now).toISOString(),
      url: gmailSentUrl(null, row.sentMessageId),
    };
  }
  if (state === "unknown" || state === "interrupted") {
    return {
      state: "unknown",
      notice: SEND_NOTICES.unknown,
      url: gmailSentUrl(null, null),
    };
  }
  if (row && state === "in_progress") {
    return {
      state: "sending",
      since: (row.claimedAt ?? now).toISOString(),
    };
  }
  const bounded = createProviderBudget(60_000, 15_000);
  const gmail = await connectGmail(context, bounded, previewSlugs);
  const { view } = await readDraft(
    gmail,
    draftId,
    row?.status === "failed" ? SEND_NOTICES.failed : null,
  );
  return view;
}
