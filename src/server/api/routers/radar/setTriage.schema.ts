import { z } from "zod";
import { triageStatusSchema } from "~/server/radar/types";

// Team triage (docs/radar-redesign-plan.md 6.6): snooze, done, reopen, or
// set the owner. At least one of status and ownerEmail must be given.
export const setTriageInput = z
  .object({
    companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    status: triageStatusSchema.optional(),
    // Snooze until; defaults to 7 days from now.
    until: z.coerce.date().optional(),
    ownerEmail: z.string().email().max(200).nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.ownerEmail !== undefined, {
    message: "Nothing to change",
  });

export type SetTriageInput = z.infer<typeof setTriageInput>;
