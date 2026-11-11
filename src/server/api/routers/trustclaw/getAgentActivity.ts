import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { describeAgentRun } from "./agent/agent-activity";
import { getAgentActivityInput } from "./getAgentActivity.schema";

// An agent's recent heartbeat and task runs, newest first: the CronRun rows
// of the jobs that belong to it now (a task handed over brings its history
// along).
export const getAgentActivity = protectedProcedure
  .input(getAgentActivityInput)
  .query(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) return { items: [], nextCursor: undefined };
    const agent = await db.conversation.findFirst({
      where: { id: input.conversationId, instanceId: instance.id },
      select: { id: true },
    });
    if (!agent) return { items: [], nextCursor: undefined };

    const runs = await db.cronRun.findMany({
      // instanceId on the run as well: the ownership check for every row.
      where: { instanceId: instance.id, job: { conversationId: agent.id } },
      select: {
        id: true,
        status: true,
        trigger: true,
        startedAt: true,
        finishedAt: true,
        error: true,
        resultText: true,
        inputTokens: true,
        outputTokens: true,
        job: { select: { id: true, kind: true, prompt: true } },
      },
      // id tiebreak keeps cursor paging stable across equal timestamps.
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });

    let nextCursor: string | undefined;
    if (runs.length > input.limit) {
      nextCursor = runs.pop()?.id;
    }
    return {
      items: runs.map((run) => ({
        id: run.id,
        jobId: run.job.id,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        trigger: run.trigger,
        tokens: run.inputTokens + run.outputTokens,
        ...describeAgentRun(run),
      })),
      nextCursor,
    };
  });
