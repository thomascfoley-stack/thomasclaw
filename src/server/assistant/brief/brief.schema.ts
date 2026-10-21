import { z } from "zod";

const sourceStatus = z.enum(["ready", "partial", "unavailable"]);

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
        tainted: z.literal(true),
      }),
    ),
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
