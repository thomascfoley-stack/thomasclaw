import { Cron } from "croner";
import moment from "moment-timezone";
import { SDR_LANE_CONFIG, SDR_TIME_ZONE } from "./config";
import type { SdrLaneId } from "./types";

// Pure: which scheduled slot a fire belongs to. A QStash delivery a little
// late (or retried) maps to the same slot, so the run row's (lane, slotKey)
// uniqueness absorbs duplicates; the backstop sweep uses the same key.

const SLOT_TOLERANCE_MS = 3 * 60_000;
const LOOKBACK_MS = 26 * 3_600_000;

export function slotKeyOf(slot: Date): string {
  return moment.tz(slot, SDR_TIME_ZONE).format("YYYY-MM-DDTHH:mm");
}

// The latest scheduled occurrence at or before now (plus a small tolerance
// for a fire that arrives a moment early), or null when none in the last day.
export function currentSlot(lane: SdrLaneId, now: Date): Date | null {
  const cron = new Cron(SDR_LANE_CONFIG[lane].cron, { timezone: SDR_TIME_ZONE });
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

export function nextSlot(lane: SdrLaneId, now: Date): Date | null {
  return new Cron(SDR_LANE_CONFIG[lane].cron, { timezone: SDR_TIME_ZONE }).nextRun(now);
}

// A missed slot the backstop may still run: on the same PT date as now and
// within the lane's catch-up window.
export function catchUpSlot(lane: SdrLaneId, now: Date): Date | null {
  const slot = currentSlot(lane, now);
  if (!slot || slot.getTime() > now.getTime()) return null;
  const sameDay =
    moment.tz(slot, SDR_TIME_ZONE).format("YYYY-MM-DD") ===
    moment.tz(now, SDR_TIME_ZONE).format("YYYY-MM-DD");
  if (!sameDay) return null;
  const late = now.getTime() - slot.getTime();
  return late <= SDR_LANE_CONFIG[lane].catchUpMinutes * 60_000 ? slot : null;
}

export function qstashCron(lane: SdrLaneId): string {
  return `CRON_TZ=${SDR_TIME_ZONE} ${SDR_LANE_CONFIG[lane].cron}`;
}
