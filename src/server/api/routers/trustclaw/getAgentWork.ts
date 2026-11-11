import { z } from "zod";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { HEARTBEAT_JOB_KIND } from "./agent/agent-identity";

// One agent's work: its heartbeat, what it has flagged for the user, and
// the scheduled tasks that belong to it.
export const getAgentWork = protectedProcedure
  .input(z.object({ conversationId: z.string().min(1) }))
  .query(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) return { heartbeat: null, flags: [], jobs: [] };

    const [jobs, flags] = await Promise.all([
      db.cronJob.findMany({
        where: {
          instanceId: instance.id,
          conversationId: input.conversationId,
        },
        select: {
          id: true,
          kind: true,
          expression: true,
          prompt: true,
          timezone: true,
          enabled: true,
          lastRunAt: true,
          nextRunAt: true,
          lastError: true,
        },
        orderBy: { nextRunAt: "asc" },
      }),
      db.agentFlag.findMany({
        where: {
          instanceId: instance.id,
          conversationId: input.conversationId,
          resolvedAt: null,
        },
        select: { id: true, title: true, detail: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);
    const heartbeat = jobs.find((job) => job.kind === HEARTBEAT_JOB_KIND);
    return {
      heartbeat: heartbeat
        ? {
            jobId: heartbeat.id,
            enabled: heartbeat.enabled,
            expression: heartbeat.expression,
            timezone: heartbeat.timezone,
            lastRunAt: heartbeat.lastRunAt,
            nextRunAt: heartbeat.nextRunAt,
            lastError: heartbeat.lastError,
          }
        : null,
      flags,
      jobs: jobs
        .filter((job) => job.kind !== HEARTBEAT_JOB_KIND)
        .map((job) => ({
          jobId: job.id,
          expression: job.expression,
          prompt: job.prompt,
          timezone: job.timezone,
        })),
    };
  });
