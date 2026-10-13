import "server-only";

import moment from "moment-timezone";
import { RADAR_TIMING } from "./config";

// Pure slot-key and schedule helpers (docs/competitor-radar.md 3.2).
// Vercel Hobby fires a cron anywhere within its hour, so an activity slot is
// the PT date plus am/pm: 14:00-14:59 UTC is always the morning of the PT
// date and 22:00-22:59 UTC always its afternoon, in PDT and PST alike. The
// QStash schedules (07:00 / 15:00 PT) map to the same keys.

const TZ = RADAR_TIMING.timeZone;

function pt(now: Date): moment.Moment {
  return moment.tz(now, TZ);
}

export function activitySlot(now: Date): { slotKey: string; label: string } {
  const local = pt(now);
  const half = local.hour() < 12 ? "am" : "pm";
  return {
    slotKey: `activity:${local.format("YYYY-MM-DD")}:${half}`,
    label: `${local.format("MMM D")} ${half === "am" ? "morning" : "afternoon"} scan`,
  };
}

export function rosterSlot(now: Date): { slotKey: string; label: string } {
  const local = pt(now);
  const week = String(local.isoWeek()).padStart(2, "0");
  return {
    slotKey: `roster:${local.isoWeekYear()}-W${week}`,
    label: `Week ${local.isoWeek()} roster refresh`,
  };
}

// The UTC cron instant (14:00 or 22:00 UTC) of now's am/pm slot. Both fall on
// the same calendar date as the PT date (they are 06:00-07:00 and 14:00-15:00
// PT), so the PT date is also the UTC date of the cron.
export function activitySlotCronAt(now: Date): Date {
  const local = pt(now);
  const [amHour, pmHour] = RADAR_TIMING.vercelScanCronHoursUtc;
  const hour = local.hour() < 12 ? amHour : pmHour;
  return new Date(
    Date.UTC(local.year(), local.month(), local.date(), hour, 0, 0, 0),
  );
}

export function nextScheduledScanAt(now: Date, o: { qstash: boolean }): Date {
  if (o.qstash) {
    // Exact 07:00 / 15:00 America/Los_Angeles.
    const local = pt(now);
    for (let day = 0; day < 3; day++) {
      for (const hour of [7, 15]) {
        const candidate = local
          .clone()
          .add(day, "day")
          .set({ hour, minute: 0, second: 0, millisecond: 0 });
        if (candidate.valueOf() > now.getTime()) return candidate.toDate();
      }
    }
  }
  const base = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  for (let day = 0; day < 3; day++) {
    for (const hour of RADAR_TIMING.vercelScanCronHoursUtc) {
      const candidate = new Date(base.getTime() + day * 86_400_000);
      candidate.setUTCHours(hour);
      if (candidate.getTime() > now.getTime()) return candidate;
    }
  }
  return new Date(now.getTime() + 12 * 3_600_000);
}

// "3 PM PT", or "Oct 14, 7 AM PT" when the next scan is on another PT day.
export function nextScanShortLabel(now: Date, o: { qstash: boolean }): string {
  const at = pt(nextScheduledScanAt(now, o));
  const sameDay = at.format("YYYY-MM-DD") === pt(now).format("YYYY-MM-DD");
  const day = sameDay ? "" : `${at.format("MMM D")}, `;
  const time = at.minute() === 0 ? at.format("h A") : at.format("h:mm A");
  return `${day}${time} PT`;
}

// "about 3 PM PT (may start up to an hour late)" on Vercel Cron alone,
// "3 PM PT" with the exact QStash schedules.
export function nextScanLabel(now: Date, o: { qstash: boolean }): string {
  const short = nextScanShortLabel(now, o);
  if (o.qstash) return short;
  return `about ${short} (may start up to an hour late)`;
}
