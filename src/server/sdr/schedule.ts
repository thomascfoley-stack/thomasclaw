import "server-only";

import { z } from "zod";
import { env } from "~/env";
import {
  getQstashSchedule,
  isQstashEnabled,
  publishSelfPost,
  upsertQstashSchedule,
} from "~/server/clients/qstash";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";
import { isSdrEnabled } from "./access";
import { SDR_QSTASH_SCHEDULE_PREFIX, SDR_TIMING } from "./config";
import { laneLimitsOf } from "./lane-settings-db";
import { getSdrLanes, getSdrSettings } from "./settings";
import { catchUpSlot, qstashCron, slotKeyOf } from "./slots";
import {
  SDR_LANES,
  sdrLaneSchema,
  sdrRunModeSchema,
  type SdrLaneId,
  type SdrRunMode,
} from "./types";

// The SDR's own crons. In production QStash fires each lane on its PT
// schedule (one schedule per lane, CRON_TZ so DST is QStash's problem) at
// POST /api/sdr/run; the daily Vercel cron hits /api/sdr/sweep as the
// backstop, which runs a lane's missed slot once and re-arms the schedules.
// Self-hosted, the worker calls the same sweep on a timer.

export function sdrBaseUrl(): string | null {
  const base = env.NEXT_PUBLIC_APP_URL;
  return base ? base.replace(/\/+$/, "") : null;
}

export function sdrRouteUrl(route: "run" | "sweep"): string {
  const base = sdrBaseUrl();
  if (!base) throw new Error("[sdr] NEXT_PUBLIC_APP_URL is not set");
  return `${base}/api/sdr/${route}`;
}

export function sdrQstashEnabled(): boolean {
  const base = sdrBaseUrl();
  return (
    isQstashEnabled() &&
    !!base &&
    base.startsWith("https://") &&
    (!!env.QSTASH_CURRENT_SIGNING_KEY || !!env.QSTASH_NEXT_SIGNING_KEY)
  );
}

export function scheduleIdOf(lane: SdrLaneId): string {
  return `${SDR_QSTASH_SCHEDULE_PREFIX}${lane.replace(/_/g, "-")}`;
}

// What a POST to /api/sdr/run may carry. A signed QStash schedule sends only
// {lane}; the bearer callers (backstop, Run now) add the rest.
export const sdrRunBodySchema = z.object({
  lane: sdrLaneSchema,
  trigger: z.enum(["backstop", "manual"]).optional(),
  mode: sdrRunModeSchema.optional(),
  slotKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .optional(),
  limitOverride: z.number().int().min(0).max(10).nullish(),
  startedByEmail: z.string().email().max(200).nullish(),
});
export type SdrRunBody = z.infer<typeof sdrRunBodySchema>;

export type ScheduleHealth = {
  lane: SdrLaneId;
  scheduleId: string;
  installed: boolean;
  upToDate: boolean;
  isPaused: boolean;
};

export async function ensureSdrSchedules(): Promise<ScheduleHealth[] | null> {
  if (!isSdrEnabled() || !sdrQstashEnabled()) return null;
  const destination = sdrRouteUrl("run");
  const out: ScheduleHealth[] = [];
  const limits = await laneLimitsOf();
  for (const lane of SDR_LANES) {
    const scheduleId = scheduleIdOf(lane);
    const cron = qstashCron(limits[lane].cron);
    try {
      const current = await getQstashSchedule(scheduleId);
      const upToDate =
        current !== null &&
        !current.isPaused &&
        current.destination === destination &&
        current.cron === cron;
      if (!upToDate) {
        await upsertQstashSchedule({
          scheduleId,
          destination,
          cron,
          body: JSON.stringify({ lane }),
          retries: 2,
        });
        console.warn(`[sdr] qstash schedule ${scheduleId} upserted`);
      }
      out.push({
        lane,
        scheduleId,
        installed: true,
        upToDate: true,
        isPaused: false,
      });
    } catch (error) {
      console.error(
        `[sdr] qstash schedule ${scheduleId} failed: ${error instanceof Error ? error.message : "error"}`,
      );
      out.push({
        lane,
        scheduleId,
        installed: false,
        upToDate: false,
        isPaused: false,
      });
    }
  }
  return out;
}

export async function getSdrScheduleHealth(): Promise<ScheduleHealth[] | null> {
  if (!sdrQstashEnabled()) return null;
  const destination = sdrRouteUrl("run");
  const out: ScheduleHealth[] = [];
  const limits = await laneLimitsOf();
  for (const lane of SDR_LANES) {
    const scheduleId = scheduleIdOf(lane);
    try {
      const current = await getQstashSchedule(scheduleId);
      out.push({
        lane,
        scheduleId,
        installed: current !== null,
        upToDate:
          current !== null &&
          current.destination === destination &&
          current.cron === qstashCron(limits[lane].cron),
        isPaused: current?.isPaused ?? false,
      });
    } catch {
      out.push({
        lane,
        scheduleId,
        installed: false,
        upToDate: false,
        isPaused: false,
      });
    }
  }
  return out;
}

// Starts one lane run in a fresh function: through QStash when it is set up
// (a fresh external request, so no self-call chain), else a direct POST with
// the cron bearer that is acknowledged at once.
export async function requestSdrRun(body: {
  lane: SdrLaneId;
  trigger: "backstop" | "manual";
  mode: SdrRunMode;
  slotKey?: string;
  limitOverride?: number | null;
  startedByEmail?: string | null;
}): Promise<boolean> {
  const payload: SdrRunBody = { ...body };
  const dedup = `sdr-${body.lane}-${body.slotKey ?? crypto.randomUUID()}`;
  if (sdrQstashEnabled()) {
    const ok = await publishSelfPost({
      path: "/api/sdr/run",
      body: payload,
      deduplicationId: dedup,
    });
    if (ok) return true;
  }
  const secret = env.CRON_SECRET;
  if (env.NODE_ENV !== "development" && !secret) {
    console.warn("[sdr] run dispatch refused: CRON_SECRET missing");
    return false;
  }
  try {
    const res = await fetch(selfUrl("/api/sdr/run"), {
      method: "POST",
      headers: {
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.warn(`[sdr] run dispatch failed: ${res.status}`);
    return res.ok;
  } catch (error) {
    console.warn(
      `[sdr] run dispatch failed: ${error instanceof Error ? error.name : "error"}`,
    );
    return false;
  }
}

// A run row still "running" long after its function must have ended (a kill
// skips finalize) is closed as failed, so it never reads as in progress or
// as a success.
export async function closeStaleRuns(now: Date): Promise<number> {
  const res = await db.sdrRun.updateMany({
    where: {
      status: "running",
      startedAt: { lt: new Date(now.getTime() - SDR_TIMING.laneLockStaleMs) },
    },
    data: {
      status: "failed",
      error: "The run did not finish (its function was stopped).",
      finishedAt: now,
    },
  });
  return res.count;
}

// The backstop: closes stale runs, runs each unpaused lane's missed slot of
// today once (the slot key makes a second sweep or a late QStash fire a
// no-op), and re-arms the QStash schedules.
export async function sweepSdr(now: Date): Promise<{
  closed: number;
  dispatched: SdrLaneId[];
}> {
  if (!isSdrEnabled()) return { closed: 0, dispatched: [] };
  const closed = await closeStaleRuns(now);
  const [settings, lanes] = await Promise.all([
    getSdrSettings(),
    getSdrLanes(),
  ]);
  const limits = await laneLimitsOf(lanes);
  const dispatched: SdrLaneId[] = [];
  if (!settings.paused) {
    for (const lane of SDR_LANES) {
      if (lanes.get(lane)?.paused ?? true) continue;
      const slot = catchUpSlot(limits[lane], now);
      if (!slot) continue;
      const slotKey = slotKeyOf(slot);
      const existing = await db.sdrRun.findUnique({
        where: { lane_slotKey: { lane, slotKey } },
        select: { id: true },
      });
      if (existing) continue;
      if (
        await requestSdrRun({
          lane,
          trigger: "backstop",
          mode: "live",
          slotKey,
        })
      ) {
        dispatched.push(lane);
      }
    }
  }
  await ensureSdrSchedules();
  return { closed, dispatched };
}
