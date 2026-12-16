import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getCronJobsInput } from "./getCronJobs.schema";
import { HEARTBEAT_JOB_KIND } from "./agent/agent-identity";
import { isOver } from "./agent/tools/schedule-once";
import { deletedAgentIds, notOnDeletedAgents } from "./deleted-agent-jobs";

export const getCronJobs = protectedProcedure
  .input(getCronJobsInput)
  .query(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!instance) {
      return { items: [], nextCursor: undefined, total: 0 };
    }

    // An agent's heartbeat is managed from the agent, not listed as a task,
    // and a deleted agent's paused tasks are hidden with it.
    const where = input.jobId
      ? { instanceId: instance.id, id: input.jobId }
      : {
          instanceId: instance.id,
          kind: { not: HEARTBEAT_JOB_KIND },
          ...notOnDeletedAgents(await deletedAgentIds(instance.id)),
        };
    const [total, jobs] = await Promise.all([
      db.cronJob.count({ where }),
      db.cronJob.findMany({
        where,
        select: {
          id: true,
          expression: true,
          prompt: true,
          timezone: true,
          enabled: true,
          lastRunAt: true,
          nextRunAt: true,
          lockedAt: true,
          lastError: true,
          consecutiveFailures: true,
          conversationId: true,
        },
        // id tiebreak: nextRunAt is null for every disabled job, and cursor
        // paging over a non-unique sort key can skip or duplicate rows.
        orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      }),
    ]);

    let nextCursor: string | undefined;
    if (jobs.length > input.limit) {
      const nextItem = jobs.pop();
      nextCursor = nextItem?.id;
    }

    return {
      items: jobs.map((job) => ({
        ...job,
        // A one-time task that has had its turn: done, not paused.
        over: !job.nextRunAt && isOver(job.expression, job.timezone),
      })),
      nextCursor,
      // Every task the account has, so the list can say how many sit past
      // the loaded pages.
      total,
    };
  });
