import { z } from "zod";

export const briefTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour");

export const setBriefScheduleInput = z.object({
  enabled: z.boolean(),
  time: briefTime,
  weekdaysOnly: z.boolean(),
});
export type SetBriefScheduleInput = z.infer<typeof setBriefScheduleInput>;

export const briefScheduleView = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  time: briefTime,
  weekdaysOnly: z.boolean(),
  timezone: z.string(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  lastRunStatus: z.string().nullable(),
  lastError: z.string().nullable(),
  // True when QStash is configured and fires jobs at their exact minute;
  // otherwise jobs run when the daily sweeper next passes.
  exactTiming: z.boolean(),
});
export type BriefScheduleView = z.infer<typeof briefScheduleView>;
