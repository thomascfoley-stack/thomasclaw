import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import { smokeBreakRow } from "~/server/office/smoke-break/rows";
import { claudeKeySourceFor } from "~/server/api/routers/trustclaw/agent/resolve-model";

const RECENT = 7;

// The last week of the owner's smoke breaks (the latest with its whole
// transcript), the settings, and the job's next fire.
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
      where: { instanceId: instance.id, spaceId: null },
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
    hasClaude: !!claudeKeySourceFor(
      ctx.session.user,
      !!instance.anthropicApiKey,
    ),
    breaks: rows.map((row, index) => smokeBreakRow(row, index === 0)),
  };
});
