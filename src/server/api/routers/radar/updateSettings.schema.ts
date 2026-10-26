import { z } from "zod";
import { scanDaySchema, trackedRoleSchema } from "~/server/radar/types";

export const updateSettingsInput = z
  .object({
    slackChannelId: z
      .string()
      .regex(/^[CG][A-Z0-9]{8,12}$/, "A Slack channel id, e.g. C0123456789"),
    slackChannelLabel: z.string().min(1).max(80),
    monitoredRoles: z.array(trackedRoleSchema).min(1),
    // PT weekdays for the scheduled 07:00 activity scan; all 7 = daily.
    scanDays: z
      .array(scanDaySchema)
      .min(1, "Pick at least one scan day")
      .max(7)
      .refine((days) => new Set(days).size === days.length, {
        message: "Each scan day only once",
      }),
    activityMaxItemsPerProfile: z.number().int().min(1).max(50),
    activityBatchSize: z.number().int().min(10).max(100),
    scanBudgetUsd: z.number().min(0.5).max(100),
    rosterBudgetUsd: z.number().min(1).max(500),
    monthlyBudgetUsd: z.number().min(1).max(2000),
    enrichMaxPersonsPerScan: z.number().int().min(0).max(1000),
    publishMaxAgeHours: z.number().int().min(1).max(336),
    corroborationWindowDays: z.number().int().min(7).max(365),
    digMaxItemsPerProfile: z.number().int().min(5).max(200),
    digCooldownDays: z.number().int().min(0).max(365),
    maxDigsPerScan: z.number().int().min(0).max(20),
    digBudgetUsd: z.number().min(0).max(50),
  })
  .partial();

export type UpdateSettingsInput = z.infer<typeof updateSettingsInput>;
