import { z } from "zod";

export const requestDraftInput = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  kind: z.enum(["email_draft", "linkedin_touch"]),
  personId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  touch: z.enum(["comment", "connect", "dm"]).optional(),
  // Free text the user adds ("shorter", "mention the webinar"), kept short.
  instructions: z.string().max(500).optional(),
  supersedesId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
});

export type RequestDraftInput = z.infer<typeof requestDraftInput>;
