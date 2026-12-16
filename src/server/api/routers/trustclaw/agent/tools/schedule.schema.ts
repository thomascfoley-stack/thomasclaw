import { z } from "zod";
import { ianaTimezone } from "../../updateSettings.schema";

// Some models send "" for a field they mean to leave out. Taken as text, it
// would wipe a task's instructions on an update.
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const scheduleSchema = z.object({
  action: z
    .enum(["create", "list", "update", "pause", "resume", "delete"])
    .describe("The action to perform"),
  expression: optional(z.string())
    .describe("Cron expression, for a task that repeats (create needs this or runAt; optional for update)"),
  runAt: optional(z.string())
    .describe("For a task that happens once: its date and time in the task's timezone, like 2026-12-20T15:30. Use it instead of expression"),
  prompt: optional(z.string())
    .describe("The task prompt to run on schedule (required for create, optional for update)"),
  timezone: optional(ianaTimezone)
    .describe("IANA timezone for the schedule (defaults to user's timezone)"),
  jobId: optional(z.string())
    .describe("Job ID (required for update, pause, resume and delete)"),
});

export type ScheduleInput = z.infer<typeof scheduleSchema>;
