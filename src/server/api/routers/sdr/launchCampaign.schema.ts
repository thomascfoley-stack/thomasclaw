import { z } from "zod";
import { SDR_LIMITS } from "~/server/sdr/config";

export const outboundLaneSchema = z.enum([
  "email_outbound",
  "linkedin_outbound",
]);

// A new Monaco campaign from the command center: one template, every send
// routed to the operator, optionally on autopilot at a daily rate, started
// active or paused, and optionally made a lane's campaign at once.
export const launchCampaignInput = z.object({
  name: z.string().trim().min(2).max(120),
  templateId: z.string().uuid(),
  dailyRate: z.number().int().min(1).max(SDR_LIMITS.perDayMax).nullable(),
  startPaused: z.boolean(),
  prioritized: z.boolean(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  assignTo: outboundLaneSchema.nullable(),
});
export type LaunchCampaignInput = z.infer<typeof launchCampaignInput>;
