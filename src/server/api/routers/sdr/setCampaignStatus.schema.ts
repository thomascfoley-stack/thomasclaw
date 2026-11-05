import { z } from "zod";
import { CAMPAIGN_STATUSES_SETTABLE } from "~/server/sdr/monaco";

// Pause or resume a campaign in Monaco. Completing or archiving is never
// offered: both are terminal.
export const setCampaignStatusInput = z.object({
  campaignId: z.string().uuid(),
  status: z.enum(CAMPAIGN_STATUSES_SETTABLE),
});
export type SetCampaignStatusInput = z.infer<typeof setCampaignStatusInput>;
