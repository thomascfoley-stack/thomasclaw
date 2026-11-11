import { z } from "zod";

const sourceStatus = z.enum(["ready", "partial", "unavailable"]);

// The rules only ever say "can_wait"; what they leave is "not_sorted", for
// whoever reads the brief (the chat's own model) to judge.
export const mailVerdict = z.enum(["can_wait", "not_sorted"]);

export const dailyBriefSchema = z.object({
  generatedAt: z.string().datetime(),
  timezone: z.string(),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  mail: z.object({
    status: sourceStatus,
    notice: z.string().nullable(),
    items: z.array(
      z.object({
        id: z.string(),
        from: z.string(),
        subject: z.string(),
        url: z.string().url(),
        verdict: mailVerdict,
        reason: z.string().nullable(),
        // `rule:<id>`, or null when no rule settled it.
        decidedBy: z.string().nullable(),
        // Present only on unsorted mail, so the reader can judge it.
        snippet: z.string().nullable(),
        tainted: z.literal(true),
      }),
    ),
    sorting: z.object({
      byRules: z.number().int(),
      notSorted: z.number().int(),
    }),
  }),
  meetings: z.object({
    status: sourceStatus,
    notice: z.string().nullable(),
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        start: z.string(),
        end: z.string(),
        allDay: z.boolean(),
        url: z.string().url().nullable(),
        tainted: z.literal(true),
      }),
    ),
  }),
});

export type DailyBrief = z.infer<typeof dailyBriefSchema>;
