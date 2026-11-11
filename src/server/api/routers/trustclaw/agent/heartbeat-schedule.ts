import { z } from "zod";

// How often an agent's heartbeat wakes, stored as the heartbeat job's cron
// expression (in the browser's timezone). Pure, shared with the setup dialog.

export const heartbeatIntervalSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(6),
  z.literal(12),
  z.literal(24),
]);
export type HeartbeatInterval = z.infer<typeof heartbeatIntervalSchema>;
export const HEARTBEAT_INTERVALS: readonly HeartbeatInterval[] =
  heartbeatIntervalSchema.options.map((option) => option.value);

export interface HeartbeatSchedule {
  everyHours: HeartbeatInterval;
  // Weekdays 8 to 5 only, or around the clock.
  workHours: boolean;
}

export const DEFAULT_HEARTBEAT_SCHEDULE: HeartbeatSchedule = {
  everyHours: 1,
  workHours: true,
};

export function isHeartbeatInterval(value: number): value is HeartbeatInterval {
  return HEARTBEAT_INTERVALS.some((interval) => interval === value);
}

// Work hours start on the hour at 8 and step through 5pm, so "every 3 hours"
// is 8, 11, 2 and 5. Once a day is 8am. Every expression is distinct, so
// parseHeartbeatSchedule can read any of them back.
export function heartbeatExpression(schedule: HeartbeatSchedule): string {
  const { everyHours, workHours } = schedule;
  if (workHours) {
    if (everyHours === 1) return "0 8-17 * * 1-5";
    if (everyHours === 24) return "0 8 * * 1-5";
    return `0 8-17/${everyHours} * * 1-5`;
  }
  if (everyHours === 1) return "0 * * * *";
  if (everyHours === 24) return "0 8 * * *";
  return `0 */${everyHours} * * *`;
}

// Null for an expression this picker didn't write.
export function parseHeartbeatSchedule(
  expression: string | null | undefined,
): HeartbeatSchedule | null {
  const wanted = expression?.trim().replace(/\s+/g, " ");
  if (!wanted) return null;
  for (const workHours of [true, false]) {
    for (const everyHours of HEARTBEAT_INTERVALS) {
      if (heartbeatExpression({ everyHours, workHours }) === wanted) {
        return { everyHours, workHours };
      }
    }
  }
  return null;
}
