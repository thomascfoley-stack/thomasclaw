import { z } from "zod";
import { ianaTimezone } from "../../updateSettings.schema";

export const scheduleSchema = z.object({
  action: z
    .enum(["create", "list", "update", "pause", "resume", "delete"])
    .describe("The action to perform"),
  expression: z
    .string()
    .optional()
    .describe("Cron expression for scheduling (required for create, optional for update)"),
  prompt: z
    .string()
    .optional()
    .describe("The task prompt to run on schedule (required for create, optional for update)"),
  timezone: ianaTimezone
    .optional()
    .describe("IANA timezone for the schedule (defaults to user's timezone)"),
  jobId: z
    .string()
    .optional()
    .describe("Job ID (required for update, pause, resume and delete)"),
});

export type ScheduleInput = z.infer<typeof scheduleSchema>;
