import { z } from "zod";

// Gmail draft ids (users.drafts) look like "r-123…" or "r123…"; they are not
// message ids. Anything else is refused before Gmail is called.
export const gmailDraftId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,128}$/);

export const draftSendViewInput = z.object({ draftId: gmailDraftId });
export type DraftSendViewInput = z.infer<typeof draftSendViewInput>;

export const sendDraftInput = z.object({
  draftId: gmailDraftId,
  // The hash of the preview the user saw: the approval contract.
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  // The UI's confirm step; a request without it is rejected.
  confirm: z.literal(true),
});
export type SendDraftInput = z.infer<typeof sendDraftInput>;

export const sendAccessInput = z.object({
  conversationId: z.string().trim().min(1).max(100),
});
export const sendAccessOutput = z.object({ enabled: z.boolean() });

// Why a draft can be previewed but not sent from the app.
export const SEND_BLOCKED_REASONS = [
  "attachments",
  "html_only",
  "no_recipients",
  "too_long",
] as const;

// Exactly what the hash covers is to, cc, bcc, subject and body. The rest
// explains the draft (whose mailbox, whether Gmail adds a formatted copy).
export const draftPreview = z.object({
  draftId: z.string(),
  from: z.string().nullable(),
  to: z.string(),
  cc: z.string(),
  bcc: z.string(),
  subject: z.string(),
  body: z.string(),
  // The draft also carries an HTML version of this text (it was edited in
  // Gmail); recipients may see it formatted.
  formattedCopy: z.boolean(),
  blocked: z
    .object({ reason: z.enum(SEND_BLOCKED_REASONS), notice: z.string() })
    .nullable(),
  draftUrl: z.string().url(),
  tainted: z.literal(true),
});
export type DraftPreview = z.infer<typeof draftPreview>;

export const readyDraftView = z.object({
  state: z.literal("ready"),
  preview: draftPreview,
  previewHash: z.string(),
  // A previous attempt that provably did not go out.
  lastFailure: z.string().nullable(),
});
export type ReadyDraftView = z.infer<typeof readyDraftView>;

export const draftSendView = z.discriminatedUnion("state", [
  readyDraftView,
  z.object({ state: z.literal("sending"), since: z.string().datetime() }),
  z.object({
    state: z.literal("sent"),
    sentAt: z.string().datetime(),
    url: z.string().url(),
  }),
  z.object({
    state: z.literal("unknown"),
    notice: z.string(),
    url: z.string().url(),
  }),
]);
export type DraftSendView = z.infer<typeof draftSendView>;

export const sendDraftOutput = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("sent"),
    sentAt: z.string().datetime(),
    url: z.string().url(),
    // True when the ledger already held this draft as sent: nothing new went
    // out on this request.
    alreadySent: z.boolean(),
  }),
  // Provably not sent (Gmail refused it); the user may try again.
  z.object({ outcome: z.literal("failed"), notice: z.string() }),
  // It may have gone out. Never retried, by the app or the button.
  z.object({
    outcome: z.literal("unknown"),
    notice: z.string(),
    url: z.string().url(),
  }),
  // The draft changed in Gmail since the preview: nothing was sent, and
  // this is the fresh preview to review.
  z.object({
    outcome: z.literal("changed"),
    notice: z.string(),
    view: readyDraftView,
  }),
  z.object({ outcome: z.literal("in_progress"), notice: z.string() }),
]);
export type SendDraftOutput = z.infer<typeof sendDraftOutput>;

// --- Provider shapes (Gmail through Composio) -----------------------------

const header = z.object({
  name: z.string().max(200),
  value: z.string().max(20_000),
});

type DraftPart = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: DraftPart[];
};
const draftPart: z.ZodType<DraftPart> = z.lazy(() =>
  z.object({
    mimeType: z.string().max(200).optional(),
    filename: z.string().max(1000).optional(),
    headers: z.array(header).max(200).optional(),
    body: z
      .object({
        data: z.string().max(8_000_000).optional(),
        attachmentId: z.string().max(2000).optional(),
        size: z.number().optional(),
      })
      .optional(),
    parts: z.array(draftPart).max(100).optional(),
  }),
);

// users.drafts.get in `full` format: the draft id plus its message, whose
// payload is a MIME tree with base64url bodies. Composio's processed
// `messageText` / `attachmentList` are accepted when present.
export const gmailDraftFull = z.object({
  id: z.string().max(200),
  message: z.object({
    id: z.string().max(200).optional(),
    threadId: z.string().max(200).optional(),
    labelIds: z.array(z.string().max(100)).max(100).optional(),
    messageText: z.string().max(8_000_000).optional(),
    attachmentList: z.array(z.object({}).passthrough()).max(500).optional(),
    payload: z.object({
      mimeType: z.string().max(200).optional(),
      filename: z.string().max(1000).optional(),
      headers: z.array(header).max(500).default([]),
      body: z
        .object({
          data: z.string().max(8_000_000).optional(),
          attachmentId: z.string().max(2000).optional(),
          size: z.number().optional(),
        })
        .optional(),
      parts: z.array(draftPart).max(100).optional(),
    }),
  }),
});
export type GmailDraftFull = z.infer<typeof gmailDraftFull>;

// users.drafts.send answers with the sent Message.
export const gmailSentMessage = z.object({
  id: z.string().max(200).optional(),
  threadId: z.string().max(200).optional(),
  labelIds: z.array(z.string().max(100)).max(100).optional(),
});
