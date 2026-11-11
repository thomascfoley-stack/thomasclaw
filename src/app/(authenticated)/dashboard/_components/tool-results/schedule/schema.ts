import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import { z } from "zod";

const job = z
  .object({
    jobId: z.string().min(1),
    expression: z.string().min(1),
    prompt: z.string(),
    timezone: z.string().optional(),
  })
  .passthrough();

const single = job.extend({
  created: z.literal(true).optional(),
  updated: z.literal(true).optional(),
  paused: z.literal(true).optional(),
  resumed: z.literal(true).optional(),
  deleted: z.literal(true).optional(),
});

const listing = z.object({ jobs: z.array(job) }).passthrough();

export type ScheduleCardJob = {
  jobId: string;
  expression: string;
  prompt: string;
  timezone?: string;
};

export type ScheduleCardAction =
  | "created"
  | "updated"
  | "paused"
  | "resumed"
  | "deleted"
  | "list";

export type ScheduleCardData = {
  action: ScheduleCardAction;
  jobs: ScheduleCardJob[];
};

const ACTIONS = ["created", "updated", "paused", "resumed", "deleted"] as const;

// What the schedule tool did, read from its persisted output. Anything
// unrecognised (an error result, an old delete that kept no details) yields
// null and the plain tool chip is shown instead.
export function parseScheduleResult(
  toolCall: DynamicToolUIPart | ToolUIPart,
): ScheduleCardData | null {
  if (getToolName(toolCall) !== "schedule") return null;
  if (toolCall.state !== "output-available") return null;

  const one = single.safeParse(toolCall.output);
  if (one.success) {
    const action = ACTIONS.find((key) => one.data[key] === true);
    if (!action) return null;
    const { jobId, expression, prompt, timezone } = one.data;
    return { action, jobs: [{ jobId, expression, prompt, timezone }] };
  }

  const many = listing.safeParse(toolCall.output);
  if (many.success && many.data.jobs.length > 0) {
    return {
      action: "list",
      jobs: many.data.jobs.map(({ jobId, expression, prompt, timezone }) => ({
        jobId,
        expression,
        prompt,
        timezone,
      })),
    };
  }
  return null;
}
