import { Cron } from "croner";
import moment from "moment-timezone";
import { SDR_TIME_ZONE } from "./config";

// Pure: which scheduled slot a fire belongs to. A QStash delivery a little
// late (or retried) maps to the same slot, so the run row's (lane, slotKey)
// uniqueness absorbs duplicates; the backstop sweep uses the same key. The
// schedule is the lane's resolved one (lane-settings.ts): its cron in
// Pacific time and its catch-up window.

export type LaneSchedule = { cron: string; catchUpMinutes: number };

const SLOT_TOLERANCE_MS = 3 * 60_000;
const LOOKBACK_MS = 26 * 3_600_000;

export function slotKeyOf(slot: Date): string {
  return moment.tz(slot, SDR_TIME_ZONE).format("YYYY-MM-DDTHH:mm");
}

// The latest scheduled occurrence at or before now (plus a small tolerance
// for a fire that arrives a moment early), or null when none in the last day.
export function currentSlot(schedule: LaneSchedule, now: Date): Date | null {
  const cron = new Cron(schedule.cron, { timezone: SDR_TIME_ZONE });
  const limit = now.getTime() + SLOT_TOLERANCE_MS;
  let last: Date | null = null;
  let cursor = new Date(now.getTime() - LOOKBACK_MS);
  for (let i = 0; i < 200; i += 1) {
    const next = cron.nextRun(cursor);
    if (!next || next.getTime() > limit) break;
    last = next;
    cursor = next;
  }
  return last;
}

export function nextSlot(schedule: LaneSchedule, now: Date): Date | null {
  return new Cron(schedule.cron, { timezone: SDR_TIME_ZONE }).nextRun(now);
}

// A missed slot the backstop may still run: on the same PT date as now and
// within the lane's catch-up window.
export function catchUpSlot(schedule: LaneSchedule, now: Date): Date | null {
  const slot = currentSlot(schedule, now);
  if (!slot || slot.getTime() > now.getTime()) return null;
  const sameDay =
    moment.tz(slot, SDR_TIME_ZONE).format("YYYY-MM-DD") ===
    moment.tz(now, SDR_TIME_ZONE).format("YYYY-MM-DD");
  if (!sameDay) return null;
  const late = now.getTime() - slot.getTime();
  return late <= schedule.catchUpMinutes * 60_000 ? slot : null;
}

export function qstashCron(cron: string): string {
  return `CRON_TZ=${SDR_TIME_ZONE} ${cron}`;
}
