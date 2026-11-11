import { z } from "zod";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { HEARTBEAT_JOB_KIND } from "./agent/agent-identity";
import {
  handoffViewSelect,
  toHandoffView,
} from "./agent/handoff/handoff-view";

const EMPTY = { heartbeat: null, flags: [], jobs: [], handoffs: [] };

// One agent's work: its heartbeat, what it has flagged for the user, the
// scheduled tasks that belong to it, and the work it handed to other agents
// or took from them. (Its profile is getAgentProfile: it comes from HydraDB,
// and this query is polled while a handoff runs.)
export const getAgentWork = protectedProcedure
  .input(z.object({ conversationId: z.string().min(1) }))
  .query(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) return EMPTY;
    // Only the caller's own chat: its handoffs are read by its id.
    const conversation = await db.conversation.findFirst({
      where: { id: input.conversationId, instanceId: instance.id },
      select: { id: true },
    });
    if (!conversation) return EMPTY;

    const [jobs, flags, handoffs] = await Promise.all([
      db.cronJob.findMany({
        where: {
          instanceId: instance.id,
          conversationId: conversation.id,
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
          conversationId: conversation.id,
          resolvedAt: null,
        },
        select: { id: true, title: true, detail: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.agentHandoff
        .findMany({
          where: {
            instanceId: instance.id,
            OR: [
              { fromConversationId: conversation.id },
              { toConversationId: conversation.id },
            ],
          },
          select: handoffViewSelect,
          orderBy: { createdAt: "desc" },
          take: 20,
        })
        .catch((error: Error) => {
          console.error(`[getAgentWork] handoffs failed: ${error.message}`);
          return [];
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
      handoffs: handoffs.map((row) => ({
        ...toHandoffView(row),
        // Seen from this agent: work it gave away, or work it took.
        direction:
          row.from.id === conversation.id
            ? ("given" as const)
            : ("received" as const),
      })),
    };
  });
