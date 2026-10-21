import { z } from "zod";
import { linkedinTouchSchema, type ActionKind } from "./types";

// What each action kind stores in RadarAction.payload (docs/
// radar-redesign-plan.md 7.1). The column is Json; every read validates it
// here, never trusting the stored shape.

const slackTextSchema = z.object({
  type: z.enum(["plain_text", "mrkdwn"]),
  text: z.string(),
  emoji: z.boolean().optional(),
  verbatim: z.boolean().optional(),
});

const slackBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("header"),
    text: z.object({
      type: z.literal("plain_text"),
      text: z.string(),
      emoji: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("section"),
    text: slackTextSchema,
    block_id: z.string().optional(),
  }),
  z.object({ type: z.literal("context"), elements: z.array(slackTextSchema) }),
  z.object({ type: z.literal("divider") }),
]);

export const slackMessagePayloadSchema = z.object({
  fallbackText: z.string(),
  blocks: z.array(slackBlockSchema),
});

// "me": post from the actor's own Slack connection; "sender": the Radar
// sender configured in Settings.
export const slackSharePayloadSchema = z.object({
  channelId: z.string(),
  channelLabel: z.string(),
  as: z.enum(["me", "sender"]),
  message: slackMessagePayloadSchema,
});
export type SlackSharePayload = z.infer<typeof slackSharePayloadSchema>;

export const linkedinTouchPayloadSchema = z.object({
  touch: linkedinTouchSchema,
  personName: z.string().nullable(),
  url: z.string().nullable(),
  text: z.string().nullable(),
});
export type LinkedinTouchPayload = z.infer<typeof linkedinTouchPayloadSchema>;

export const notePayloadSchema = z.object({ text: z.string() });
export type NotePayload = z.infer<typeof notePayloadSchema>;

// Phase 3 kinds: stored by the drafting run, executed through Composio.
export const emailPayloadSchema = z.object({
  to: z.string().nullable(),
  subject: z.string(),
  body: z.string(),
  rationale: z.string().nullable(),
});
export type EmailPayload = z.infer<typeof emailPayloadSchema>;

export const crmUpsertPayloadSchema = z.object({
  companyName: z.string(),
  domain: z.string().nullable(),
  personName: z.string().nullable(),
  personTitle: z.string().nullable(),
  note: z.string(),
});
export type CrmUpsertPayload = z.infer<typeof crmUpsertPayloadSchema>;

export const ACTION_PAYLOAD_SCHEMAS = {
  slack_share: slackSharePayloadSchema,
  brief_share: slackSharePayloadSchema,
  email_draft: emailPayloadSchema,
  email_send: emailPayloadSchema,
  crm_upsert: crmUpsertPayloadSchema,
  linkedin_touch: linkedinTouchPayloadSchema,
  note: notePayloadSchema,
} satisfies Record<ActionKind, z.ZodTypeAny>;

export type ActionPayloadOf<K extends ActionKind> = z.infer<
  (typeof ACTION_PAYLOAD_SCHEMAS)[K]
>;
