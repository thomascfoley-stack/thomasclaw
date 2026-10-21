import { z } from "zod";
import { linkedinTouchSchema } from "~/server/radar/types";

// Logs a LinkedIn touch the user did by hand (docs/radar-redesign-plan.md
// 6.5, R9): nothing is automated.
export const markTouchDoneInput = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  personId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  touch: linkedinTouchSchema,
  personName: z.string().max(200).nullable().default(null),
  url: z.string().url().max(1000).nullable().default(null),
  // A drafted touch (from the assistant) the user just did: that row is
  // marked done instead of a new one being added.
  draftActionId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
});

export type MarkTouchDoneInput = z.infer<typeof markTouchDoneInput>;
