import { z } from "zod";
import { ACCOUNT_MARKS, MARK_NOTE_MAX } from "~/server/radar/config";

export const radarMarkAccountSchema = z.object({
  companyIds: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
    .min(1)
    .max(50)
    .describe("Radar account ids (from radar_queue or radar_account)"),
  mark: z
    .enum([...ACCOUNT_MARKS, "clear"])
    .describe(
      "in_crm: already in the CRM; acted_on: already reached out; customer: already a customer; not_a_fit: never worth pursuing; clear: remove the mark so the account shows again",
    ),
  note: z.string().max(MARK_NOTE_MAX).optional(),
});

export type RadarMarkAccountInput = z.infer<typeof radarMarkAccountSchema>;
