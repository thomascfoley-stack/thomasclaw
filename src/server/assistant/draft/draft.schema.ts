import { z } from "zod";
import { gmailId } from "../brief/provider.schema";

// The only write the Assistant can make: a reply draft in the user's own
// Gmail, addressed to the sender of an inbox message the user chose. The
// recipient is derived on the server from that message, never from input.
export const createReplyDraftInput = z.object({
  messageId: gmailId,
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(10_000),
  // The UI's separate confirmation step; a request without it is rejected.
  confirm: z.literal(true),
});
export type CreateReplyDraftInput = z.infer<typeof createReplyDraftInput>;

const verification = z.object({
  // verified: read back by id, labelled DRAFT, with the expected recipient
  // and subject. mismatch: read back but different. unverified: the read
  // failed; the draft may still exist.
  status: z.enum(["verified", "mismatch", "unverified"]),
  notice: z.string().nullable(),
});

export const createReplyDraftOutput = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("created"),
    draft: z.object({
      id: z.string(),
      messageId: z.string().nullable(),
      threadId: z.string().nullable(),
      to: z.string(),
      subject: z.string(),
      url: z.string().url(),
    }),
    verification,
    tainted: z.literal(true),
  }),
  // The provider call timed out or answered without an id: Gmail may or may
  // not hold a draft. Never retried automatically.
  z.object({
    outcome: z.literal("unknown"),
    notice: z.string(),
    tainted: z.literal(true),
  }),
]);
export type CreateReplyDraftOutput = z.infer<typeof createReplyDraftOutput>;
export type CreatedReplyDraft = Extract<
  CreateReplyDraftOutput,
  { outcome: "created" }
>;

// --- Provider shapes ------------------------------------------------------

const header = z.object({
  name: z.string().max(200),
  value: z.string().max(4000),
});

const draftMessage = z.object({
  id: z.string().max(200).optional(),
  threadId: z.string().max(200).optional(),
  labelIds: z.array(z.string().max(100)).max(100).optional(),
  payload: z
    .object({ headers: z.array(header).max(200).default([]) })
    .optional(),
});

export const gmailDraftCreated = z.object({
  id: z.string().max(200).optional(),
  message: draftMessage.optional(),
});

export const gmailDraft = z.object({
  id: z.string().max(200),
  message: draftMessage.optional(),
});
