import { z } from "zod";
import { SDR_LIMITS } from "~/server/sdr/config";
import { emailRampSchema } from "~/server/sdr/lane-settings";

const uuid = z.string().uuid();
const companies = z.array(z.string().trim().min(1).max(120)).max(500);

// The ids the lanes act on, the company lists and the email ramp. Keys are
// set separately (setKeys) and never echoed back; per-lane knobs go through
// updateLane.
export const updateSettingsInput = z.object({
  monacoMcpUrl: z.string().url().startsWith("https://").max(300).optional(),
  monacoUserId: uuid.optional(),
  linearProjectId: uuid.optional(),
  linearAssigneeEmail: z.string().email().max(200).optional(),
  emailCampaignId: uuid.optional(),
  emailTemplateId: uuid.optional(),
  linkedinCampaignId: uuid.optional(),
  reservedCompanies: companies.optional(),
  competitorCompanies: companies.optional(),
  // Null puts the ramp back to the code default.
  emailRamp: emailRampSchema.max(SDR_LIMITS.rampStepsMax).nullable().optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsInput>;
