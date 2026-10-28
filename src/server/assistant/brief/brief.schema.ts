import { z } from "zod";

const sourceStatus = z.enum(["ready", "partial", "unavailable"]);

export const mailVerdict = z.enum(["needs_you", "can_wait", "not_sorted"]);

export const assistantBriefSchema = z.object({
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
        // `rule:<id>`, `model:<id>`, `error` (the model could not sort it,
        // so it is under needs you), or null when no model was asked.
        decidedBy: z.string().nullable(),
        tainted: z.literal(true),
      }),
    ),
    sorting: z.object({
      // The model that sorted what the rules left; null when sorting is off.
      model: z.string().nullable(),
      notice: z.string().nullable(),
      byRules: z.number().int(),
      byModel: z.number().int(),
      failed: z.number().int(),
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

export type AssistantBrief = z.infer<typeof assistantBriefSchema>;
