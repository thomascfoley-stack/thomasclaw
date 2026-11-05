import { z } from "zod";
import { SDR_LIMITS } from "~/server/sdr/config";
import { isValidCron } from "~/server/sdr/cron-schedule";
import { sdrLaneSchema } from "~/server/sdr/types";

const titles = z
  .array(z.string().trim().min(1).max(80))
  .max(SDR_LIMITS.titlesMax);

// One lane's settings. Null puts a value back to the code default; the
// server clamps every number to SDR_LIMITS (lane-settings.ts).
export const updateLaneInput = z.object({
  lane: sdrLaneSchema,
  cron: z
    .string()
    .trim()
    .max(60)
    .refine(
      isValidCron,
      "Five cron fields (minute hour day month weekday), numbers only.",
    )
    .nullable()
    .optional(),
  catchUpMinutes: z
    .number()
    .int()
    .min(0)
    .max(SDR_LIMITS.catchUpMinutesMax)
    .nullable()
    .optional(),
  perRun: z
    .number()
    .int()
    .min(0)
    .max(SDR_LIMITS.perRunMax)
    .nullable()
    .optional(),
  perDay: z
    .number()
    .int()
    .min(0)
    .max(SDR_LIMITS.perDayMax)
    .nullable()
    .optional(),
  cooldownDays: z
    .number()
    .int()
    .min(0)
    .max(SDR_LIMITS.cooldownDaysMax)
    .nullable()
    .optional(),
  maxScreened: z
    .number()
    .int()
    .min(1)
    .max(SDR_LIMITS.maxScreenedMax)
    .nullable()
    .optional(),
  lookbackDays: z
    .number()
    .int()
    .min(1)
    .max(SDR_LIMITS.lookbackDaysMax)
    .nullable()
    .optional(),
  autoPauseAfter: z
    .number()
    .int()
    .min(1)
    .max(SDR_LIMITS.autoPauseAfterMax)
    .nullable()
    .optional(),
  tokenBudget: z
    .number()
    .int()
    .min(0)
    .max(SDR_LIMITS.tokenBudgetMax)
    .optional(),
  titlesPrimary: titles.optional(),
  titlesSecondary: titles.optional(),
});
export type UpdateLaneInput = z.infer<typeof updateLaneInput>;
