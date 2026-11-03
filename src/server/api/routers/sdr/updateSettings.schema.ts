import { z } from "zod";
import { sdrLaneSchema } from "~/server/sdr/types";

const uuid = z.string().uuid();

// The ids the lanes act on, the reserved companies and per-lane token
// budgets. Keys are set separately (setKeys) and never echoed back.
export const updateSettingsInput = z.object({
  monacoMcpUrl: z.string().url().startsWith("https://").max(300).optional(),
  monacoUserId: uuid.optional(),
  linearProjectId: uuid.optional(),
  linearAssigneeEmail: z.string().email().max(200).optional(),
  emailCampaignId: uuid.optional(),
  emailTemplateId: uuid.optional(),
  linkedinCampaignId: uuid.optional(),
  reservedCompanies: z.array(z.string().trim().min(1).max(120)).max(500).optional(),
  tokenBudgets: z
    .array(
      z.object({
        lane: sdrLaneSchema,
        tokenBudget: z.number().int().min(0).max(5_000_000),
      }),
    )
    .max(4)
    .optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsInput>;
