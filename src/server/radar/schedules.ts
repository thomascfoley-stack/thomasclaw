import "server-only";

import {
  getQstashSchedule,
  upsertQstashSchedule,
} from "~/server/clients/qstash";
import { RADAR_QSTASH_SCHEDULES } from "./config";
import { radarQstashEnabled, radarRouteUrl } from "./runtime";

// Optional QStash schedules (docs/competitor-radar.md D2). Vercel Cron is the
// baseline; when QStash is configured these add exact 07:00/15:00 PT scans,
// the Monday roster and a 10-minute tick. Idempotent by scheduleId: a
// schedule is only written when it is missing, paused or differs.

export type RadarScheduleStatus = {
  scheduleId: string;
  destination: string;
  cron: string;
};

export type RadarScheduleHealth = RadarScheduleStatus & {
  expectedDestination: string;
  installed: boolean;
  destinationMismatch: boolean;
  isPaused: boolean;
};

const SCHEDULE_BODY = JSON.stringify({ source: "qstash" });

export async function ensureRadarSchedules(): Promise<{
  enabled: boolean;
  schedules: RadarScheduleStatus[];
}> {
  if (!radarQstashEnabled()) return { enabled: false, schedules: [] };
  const schedules: RadarScheduleStatus[] = [];
  for (const entry of RADAR_QSTASH_SCHEDULES) {
    const destination = radarRouteUrl(entry.route);
    try {
      const current = await getQstashSchedule(entry.scheduleId);
      const upToDate =
        current !== null &&
        !current.isPaused &&
        current.destination === destination &&
        current.cron === entry.cron;
      if (!upToDate) {
        await upsertQstashSchedule({
          scheduleId: entry.scheduleId,
          destination,
          cron: entry.cron,
          body: SCHEDULE_BODY,
          retries: 3,
        });
        console.warn(`[radar] qstash schedule ${entry.scheduleId} upserted`);
      }
      schedules.push({
        scheduleId: entry.scheduleId,
        destination,
        cron: entry.cron,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      console.error(
        `[radar] qstash schedule ${entry.scheduleId} failed: ${message}`,
      );
    }
  }
  return { enabled: true, schedules };
}

export async function getRadarScheduleHealth(): Promise<
  RadarScheduleHealth[] | null
> {
  if (!radarQstashEnabled()) return null;
  const out: RadarScheduleHealth[] = [];
  for (const entry of RADAR_QSTASH_SCHEDULES) {
    const expectedDestination = radarRouteUrl(entry.route);
    let current: Awaited<ReturnType<typeof getQstashSchedule>> = null;
    try {
      current = await getQstashSchedule(entry.scheduleId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      console.warn(
        `[radar] qstash schedule ${entry.scheduleId} unreadable: ${message}`,
      );
    }
    out.push({
      scheduleId: entry.scheduleId,
      destination: current?.destination ?? "",
      cron: current?.cron ?? entry.cron,
      expectedDestination,
      installed: current !== null,
      destinationMismatch:
        current !== null && current.destination !== expectedDestination,
      isPaused: current?.isPaused ?? false,
    });
  }
  return out;
}
