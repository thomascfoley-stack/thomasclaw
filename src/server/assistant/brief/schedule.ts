import "server-only";
import moment from "moment-timezone";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import {
  cancelScheduledFire,
  isQstashEnabled,
  scheduleNextFire,
} from "~/server/clients/qstash";
import { computeNextRunAt } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import type {
  BriefScheduleView,
  SetBriefScheduleInput,
} from "./schedule.schema";

export const ASSISTANT_BRIEF_JOB_KIND = "assistant_brief";

// What the Assistant thread is asked to do when the job fires. The thread's
// own prompt section defines the brief's format and rules; this stays short
// so Settings > Scheduled tasks shows something readable.
export const ASSISTANT_BRIEF_PROMPT =
  "Daily brief. Call assistant_brief and assistant_sources (items since yesterday), look up anything you need with hydra_search, then write today's brief in the Assistant thread format: meetings with prep, mail the brief marks needs_you with its reason, commitments and follow-ups with sources, and suggested automations as text only. Do not draft or contact anyone.";

export function briefCronExpression(
  time: string,
  weekdaysOnly: boolean,
): string {
  const [hours, minutes] = time.split(":").map(Number);
  return `${minutes} ${hours} * * ${weekdaysOnly ? "1-5" : "*"}`;
}

function parseExpression(expression: string): {
  time: string;
  weekdaysOnly: boolean;
} | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/.exec(expression);
  if (!match) return null;
  const minutes = Number(match[1]);
  const hours = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return {
    time: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    weekdaysOnly: match[3] === "1-5",
  };
}

async function userTimezone(userId: string): Promise<string> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  const timezone = user?.timezone ?? "UTC";
  return moment.tz.zone(timezone) ? timezone : "UTC";
}

export async function getBriefSchedule(
  userId: string,
): Promise<BriefScheduleView> {
  const instanceId = await instanceIdForUser(userId);
  const timezone = await userTimezone(userId);
  const job = await db.cronJob.findFirst({
    where: { instanceId, kind: ASSISTANT_BRIEF_JOB_KIND },
    orderBy: { id: "asc" },
    include: { runs: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  const parsed = job ? parseExpression(job.expression) : null;
  const lastRun = job?.runs[0] ?? null;
  return {
    configured: job !== null,
    enabled: job?.enabled ?? false,
    time: parsed?.time ?? "07:00",
    weekdaysOnly: parsed?.weekdaysOnly ?? true,
    timezone: job?.timezone ?? timezone,
    nextRunAt: job?.nextRunAt?.toISOString() ?? null,
    lastRunAt: job?.lastRunAt?.toISOString() ?? null,
    lastRunStatus: lastRun?.status ?? null,
    lastError: job?.lastError ?? null,
    exactTiming: isQstashEnabled(),
  };
}

export async function setBriefSchedule(
  userId: string,
  input: SetBriefScheduleInput,
): Promise<BriefScheduleView> {
  const instanceId = await instanceIdForUser(userId);
  const timezone = await userTimezone(userId);
  const expression = briefCronExpression(input.time, input.weekdaysOnly);
  let nextRunAt: Date | null = null;
  try {
    nextRunAt = input.enabled ? computeNextRunAt(expression, timezone) : null;
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That time could not be scheduled.",
    });
  }
  const existing = await db.cronJob.findFirst({
    where: { instanceId, kind: ASSISTANT_BRIEF_JOB_KIND },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  // Changing the schedule also clears any stale lock (a run in flight keeps
  // its fenced release a no-op) and resets the failure streak.
  const data = {
    expression,
    prompt: ASSISTANT_BRIEF_PROMPT,
    timezone,
    enabled: input.enabled,
    nextRunAt,
    lockedAt: null,
    lockedBy: null,
    consecutiveFailures: 0,
    lastError: null,
  };
  const job = existing
    ? await db.cronJob.update({
        where: { id: existing.id },
        data,
        select: { id: true },
      })
    : await db.cronJob.create({
        data: { instanceId, kind: ASSISTANT_BRIEF_JOB_KIND, ...data },
        select: { id: true },
      });
  if (input.enabled) await scheduleNextFire(job.id, nextRunAt);
  else await cancelScheduledFire(job.id).catch(() => undefined);
  return getBriefSchedule(userId);
}
