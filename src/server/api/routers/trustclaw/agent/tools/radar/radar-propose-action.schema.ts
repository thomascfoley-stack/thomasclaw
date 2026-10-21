import { z } from "zod";

// A draft the user reviews and approves in Radar. The model never sends
// anything (docs/radar-redesign-plan.md 6.4, R7).
export const radarProposeActionSchema = z.object({
  kind: z
    .enum(["email_draft", "linkedin_touch"])
    .describe("email_draft: subject + body. linkedin_touch: touch + text."),
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  personId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional()
    .describe("The person at the account the draft is for (from radar_account)"),
  to: z
    .string()
    .email()
    .optional()
    .describe("Recipient email, only when it is known for certain"),
  subject: z.string().max(200).optional(),
  body: z.string().max(5000).optional().describe("Plain text, no HTML"),
  touch: z
    .enum(["comment", "connect", "dm"])
    .optional()
    .describe("comment on their post, a connection note (under 300 characters), or a direct message"),
  text: z.string().max(3000).optional(),
  rationale: z
    .string()
    .max(500)
    .describe("Why this draft fits: which post and signal it answers"),
  supersedesId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional()
    .describe("A previous draft this one replaces"),
});

export type RadarProposeActionInput = z.infer<typeof radarProposeActionSchema>;
