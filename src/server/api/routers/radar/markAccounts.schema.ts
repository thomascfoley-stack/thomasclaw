import { z } from "zod";
import {
  ACCOUNT_MARKS,
  MARK_BULK_MAX,
  MARK_NOTE_MAX,
} from "~/server/radar/config";

export const accountMarkSchema = z.enum(ACCOUNT_MARKS);

export const markAccountsInput = z.object({
  companyIds: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
    .min(1, "Pick at least one account")
    .max(MARK_BULK_MAX),
  mark: accountMarkSchema,
  note: z.string().trim().max(MARK_NOTE_MAX).optional(),
  // "crm_match": the ids come from matchCrmAccounts; crmRefs carries the
  // HubSpot record per account.
  source: z.enum(["manual", "bulk", "crm_match"]).default("manual"),
  crmRefs: z
    .record(z.string(), z.string().regex(/^hubspot:[A-Za-z0-9_-]{1,40}$/))
    .optional(),
});

export type MarkAccountsInput = z.infer<typeof markAccountsInput>;
