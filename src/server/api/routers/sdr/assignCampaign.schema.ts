import { z } from "zod";
import { outboundLaneSchema } from "./launchCampaign.schema";

// Make an existing Monaco campaign the one an outbound lane enrols into.
export const assignCampaignInput = z.object({
  lane: outboundLaneSchema,
  campaignId: z.string().uuid(),
});
export type AssignCampaignInput = z.infer<typeof assignCampaignInput>;
