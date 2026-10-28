import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import {
  smokeBreakLine,
  smokeBreakParticipant,
  smokeBreakVerdict,
} from "~/server/office/smoke-break/schema";
import { z } from "zod";

const RECENT = 7;
const nightNotes = z.object({
  quiet: z.record(z.string()).optional(),
  context: z
    .object({
      memories: z.number(),
      knowledge: z.number(),
      radar: z.number(),
      asks: z.number(),
      results: z.number(),
    })
    .nullable()
    .optional(),
  round: z.number().optional(),
});

// The last week of smoke breaks (the latest with its whole transcript), the
// settings, and the job's next fire.
export const getSmokeBreaks = protectedProcedure.query(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: {
      id: true,
      smokeBreakEnabled: true,
      smokeBreakEmail: true,
      anthropicApiKey: true,
      user: { select: { email: true, timezone: true } },
    },
  });
  if (!instance) {
    return {
      enabled: false,
      email: false,
      emailTo: null,
      timezone: "UTC",
      nextRunAt: null,
      hasClaude: false,
      breaks: [],
    };
  }
  const [rows, job] = await Promise.all([
    db.officeSmokeBreak.findMany({
      where: { instanceId: instance.id },
      orderBy: { startedAt: "desc" },
      take: RECENT,
    }),
    db.cronJob.findFirst({
      where: { instanceId: instance.id, kind: SMOKE_BREAK_JOB_KIND },
      orderBy: { id: "asc" },
      select: { nextRunAt: true, enabled: true, lockedAt: true },
    }),
  ]);
  return {
    enabled: instance.smokeBreakEnabled,
    email: instance.smokeBreakEmail,
    emailTo: instance.user.email,
    timezone: instance.user.timezone,
    nextRunAt: job?.enabled ? (job.nextRunAt?.toISOString() ?? null) : null,
    hasClaude: !!instance.anthropicApiKey,
    breaks: rows.map((row, index) => {
      const verdict = smokeBreakVerdict.safeParse(row.ideas);
      const participants = z
        .array(smokeBreakParticipant)
        .safeParse(row.participants);
      const transcript = z.array(smokeBreakLine).safeParse(row.transcript);
      return {
        id: row.id,
        dayKey: row.dayKey,
        trigger: row.trigger,
        status: row.status,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        error: row.error,
        emailTo: row.emailTo,
        emailSentAt: row.emailSentAt?.toISOString() ?? null,
        emailError: row.emailError,
        participants: participants.success ? participants.data : [],
        verdict: verdict.success ? verdict.data : null,
        ...(() => {
          const notes = nightNotes.safeParse(row.notes);
          return {
            quiet: notes.success ? (notes.data.quiet ?? {}) : {},
            context: notes.success ? (notes.data.context ?? null) : null,
            round: notes.success ? (notes.data.round ?? 0) : 0,
          };
        })(),
        // Only the latest night ships its conversation; the rest are ideas.
        transcript: index === 0 && transcript.success ? transcript.data : [],
      };
    }),
  };
});
