import "server-only";

import moment from "moment-timezone";
import { RADAR_TIMING, SCAN_DAY_LABELS } from "./config";
import { SCAN_DAYS, type ScanDay } from "./types";

// Pure slot-key and schedule helpers (docs/competitor-radar.md 3.2).
// Scheduled activity scans run once a day, on RadarSettings.scanDays only.
// Vercel Hobby fires a cron anywhere within its hour, so an activity slot is
// the PT date: 14:00-14:59 UTC is always the morning of the PT date (07:00 PDT
// / 06:00 PST), and the QStash schedule (07:00 PT) maps to the same key.

const TZ = RADAR_TIMING.timeZone;
const DAY_MS = 86_400_000;
// One week plus a day: always reaches the next scan day.
const SEARCH_DAYS = 8;

function pt(now: Date): moment.Moment {
  return moment.tz(now, TZ);
}

export function activitySlot(now: Date): { slotKey: string; label: string } {
  const local = pt(now);
  return {
    slotKey: `activity:${local.format("YYYY-MM-DD")}`,
    label: `${local.format("MMM D")} scan`,
  };
}

// Slot keys of the old twice-a-day schedule for now's PT date. A scheduled
// scan that ran under them still counts as the day's scan (deploy day), so
// no second scan starts that day.
export function legacyActivitySlotKeys(now: Date): string[] {
  const date = pt(now).format("YYYY-MM-DD");
  return [`activity:${date}:am`, `activity:${date}:pm`];
}

export function rosterSlot(now: Date): { slotKey: string; label: string } {
  const local = pt(now);
  const week = String(local.isoWeek()).padStart(2, "0");
  return {
    slotKey: `roster:${local.isoWeekYear()}-W${week}`,
    label: `Week ${local.isoWeek()} roster refresh`,
  };
}

// The PT weekday code of an instant.
export function scanDayOf(now: Date): ScanDay {
  return SCAN_DAYS[pt(now).isoWeekday() - 1] ?? "mon";
}

export function isScanDay(now: Date, scanDays: readonly ScanDay[]): boolean {
  return scanDays.includes(scanDayOf(now));
}

// "Mon, Wed, Fri" in week order; "every day" for all seven.
export function scanDaysLabel(scanDays: readonly ScanDay[]): string {
  const ordered = SCAN_DAYS.filter((d) => scanDays.includes(d));
  if (ordered.length === SCAN_DAYS.length) return "every day";
  return ordered.map((d) => SCAN_DAY_LABELS[d].short).join(", ");
}

// The UTC cron instant (14:00 UTC) of now's PT date. It is 06:00-07:00 PT, so
// the PT date is also the UTC date of the cron.
export function activitySlotCronAt(now: Date): Date {
  const local = pt(now);
  return new Date(
    Date.UTC(
      local.year(),
      local.month(),
      local.date(),
      RADAR_TIMING.vercelScanCronHourUtc,
      0,
      0,
      0,
    ),
  );
}

export type NextScanOptions = {
  qstash: boolean;
  scanDays: readonly ScanDay[];
};

type NextScan = { at: Date; exact: boolean };

// The next scheduled activity scan after now on a scan day. The Vercel cron
// (14:00 UTC = 07:00 PDT / 06:00 PST, firing anywhere within its hour) always
// runs, QStash adds an exact 07:00 PT call, and whichever comes first takes
// the day's slot. So with QStash it is the earlier of 07:00 PT and 14:00 UTC:
// 07:00 PDT exactly in summer, but about 06:00 PST in winter (the cron starts
// the scan and the 07:00 call gets duplicate_slot). Without QStash it is
// always the cron's 14:00 UTC, which may start up to an hour late.
function nextScan(now: Date, o: NextScanOptions): NextScan {
  const local = pt(now);
  for (let day = 0; day < SEARCH_DAYS; day++) {
    const ptDay = local.clone().add(day, "day");
    const cronAt = activitySlotCronAt(ptDay.toDate());
    let candidate: NextScan = { at: cronAt, exact: false };
    if (o.qstash) {
      const qstashAt = ptDay
        .clone()
        .set({
          hour: RADAR_TIMING.scanHourPt,
          minute: 0,
          second: 0,
          millisecond: 0,
        })
        .toDate();
      if (qstashAt.getTime() <= cronAt.getTime())
        candidate = { at: qstashAt, exact: true };
    }
    if (
      candidate.at.getTime() > now.getTime() &&
      isScanDay(candidate.at, o.scanDays)
    )
      return candidate;
  }
  // Unreachable with at least one scan day (settings guarantee it).
  return { at: new Date(now.getTime() + DAY_MS), exact: false };
}

export function nextScheduledScanAt(now: Date, o: NextScanOptions): Date {
  return nextScan(now, o).at;
}

// "7 AM PT" when the next scan is later on now's PT day, otherwise with the
// day: "Wed, Oct 14, 7 AM PT".
export function nextScanShortLabel(now: Date, o: NextScanOptions): string {
  return shortLabel(now, nextScan(now, o).at);
}

function shortLabel(now: Date, next: Date): string {
  const at = pt(next);
  const sameDay = at.format("YYYY-MM-DD") === pt(now).format("YYYY-MM-DD");
  const day = sameDay ? "" : `${at.format("ddd, MMM D")}, `;
  const time = at.minute() === 0 ? at.format("h A") : at.format("h:mm A");
  return `${day}${time} PT`;
}

// "Wed, Oct 14, 7 AM PT" when the exact QStash call is first (QStash in PDT),
// otherwise "about Wed, Oct 14, 7 AM PT (may start up to an hour late)": the
// Vercel cron alone, or QStash in PST, where the cron (06:00-06:59 PST) runs
// before the 07:00 call.
export function nextScanLabel(now: Date, o: NextScanOptions): string {
  const next = nextScan(now, o);
  const short = shortLabel(now, next.at);
  if (next.exact) return short;
  return `about ${short} (may start up to an hour late)`;
}
