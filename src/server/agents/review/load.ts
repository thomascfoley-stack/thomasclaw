import "server-only";
import { z } from "zod";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { HEARTBEAT_JOB_KIND } from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { ThreadEvent } from "./corrections";
import type { ScorecardInput } from "./scorecard";

// The rows one agent's scorecard is computed from, for one week. Bounded
// reads: content is loaded for the user's messages only.

const RUNS_MAX = 1000;
const USER_MESSAGES_MAX = 500;
const REPLIES_MAX = 2000;

const textParts = z.array(
  z.object({ type: z.string(), text: z.string().optional() }).passthrough(),
);

export function messageText(content: Prisma.JsonValue): string {
  const parsed = textParts.safeParse(content);
  if (!parsed.success) return "";
  return parsed.data
    .filter((part) => part.type === "text" && part.text)
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}

export async function loadScorecardInput(params: {
  instanceId: string;
  conversationId: string;
  start: Date;
  end: Date;
  timezone: string;
}): Promise<{ input: ScorecardInput; failures: string[]; flagTitles: string[] }> {
  const window = { gte: params.start, lt: params.end };
  const jobs = await db.cronJob.findMany({
    where: { instanceId: params.instanceId, conversationId: params.conversationId },
    select: { id: true, kind: true },
  });
  const heartbeatJobs = new Set(
    jobs.filter((job) => job.kind === HEARTBEAT_JOB_KIND).map((job) => job.id),
  );
  const [runs, flagsRaised, flagsCleared, openFlags, userRows, replyRows] =
    await Promise.all([
      jobs.length
        ? db.cronRun.findMany({
            where: { jobId: { in: jobs.map((job) => job.id) }, startedAt: window },
            select: { jobId: true, status: true, resultText: true, error: true },
            orderBy: { startedAt: "desc" },
            take: RUNS_MAX,
          })
        : Promise.resolve([]),
      db.agentFlag.findMany({
        where: { conversationId: params.conversationId, createdAt: window },
        select: { title: true, createdAt: true, resolvedAt: true },
      }),
      db.agentFlag.findMany({
        where: { conversationId: params.conversationId, resolvedAt: window },
        select: { createdAt: true, resolvedAt: true },
      }),
      db.agentFlag.count({
        where: { conversationId: params.conversationId, resolvedAt: null },
      }),
      db.message.findMany({
        where: {
          conversationId: params.conversationId,
          role: "user",
          messageType: "regular",
          memoryOff: false,
          createdAt: window,
        },
        select: { createdAt: true, content: true, source: true },
        orderBy: { createdAt: "desc" },
        take: USER_MESSAGES_MAX,
      }),
      db.message.findMany({
        where: {
          conversationId: params.conversationId,
          role: "assistant",
          messageType: "regular",
          memoryOff: false,
          createdAt: window,
        },
        select: { createdAt: true, regenerated: true },
        orderBy: { createdAt: "desc" },
        take: REPLIES_MAX,
      }),
    ]);

  const thread: ThreadEvent[] = [
    ...userRows.map((row) => ({
      role: "user" as const,
      at: row.createdAt,
      text: messageText(row.content),
      source: row.source,
    })),
    ...replyRows.map((row) => ({
      role: "assistant" as const,
      at: row.createdAt,
      regenerated: row.regenerated,
    })),
  ];
  return {
    input: {
      timezone: params.timezone,
      runs: runs.map((run) => ({
        heartbeat: heartbeatJobs.has(run.jobId),
        status: run.status,
        resultText: run.resultText,
      })),
      flagsRaised,
      flagsCleared: flagsCleared.flatMap((flag) =>
        flag.resolvedAt ? [{ createdAt: flag.createdAt, resolvedAt: flag.resolvedAt }] : [],
      ),
      openFlags,
      thread,
    },
    failures: runs.flatMap((run) =>
      run.status === "failed" && run.error ? [run.error] : [],
    ),
    flagTitles: flagsRaised.map((flag) => flag.title),
  };
}
