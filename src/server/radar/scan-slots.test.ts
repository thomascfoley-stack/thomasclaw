import { describe, expect, it } from "vitest";
import {
  activitySlot,
  activitySlotCronAt,
  isScanDay,
  legacyActivitySlotKeys,
  nextScanLabel,
  nextScanShortLabel,
  nextScheduledScanAt,
  rosterSlot,
  scanDayOf,
  scanDaysLabel,
} from "./scan-slots";
import { SCAN_DAYS, type ScanDay } from "./types";

const utc = (iso: string) => new Date(iso);
const MWF: ScanDay[] = ["mon", "wed", "fri"];
const iso = (d: Date) => d.toISOString();

// 2026-10-12 is a Monday. US DST ends 2026-11-01 and starts 2027-03-14
// (both Sundays).

describe("activitySlot", () => {
  it.each([
    // PDT (UTC-7): 14:00 UTC = 07:00
    ["2026-10-14T14:00:00Z", "activity:2026-10-14"],
    ["2026-10-14T14:59:59Z", "activity:2026-10-14"],
    // PST (UTC-8): 14:00 UTC = 06:00, QStash 07:00 PST = 15:00 UTC
    ["2026-12-02T14:00:00Z", "activity:2026-12-02"],
    ["2026-12-02T14:59:00Z", "activity:2026-12-02"],
    ["2026-12-02T15:00:00Z", "activity:2026-12-02"],
    // 23:30 PDT is still the PT date, though UTC is the next day
    ["2026-10-15T06:30:00Z", "activity:2026-10-14"],
  ])("%s → %s (one slot per PT date)", (at, key) => {
    expect(activitySlot(utc(at)).slotKey).toBe(key);
  });

  it("is stable across both DST changes", () => {
    for (const [at, key] of [
      ["2026-10-31T14:30:00Z", "activity:2026-10-31"],
      ["2026-11-01T14:30:00Z", "activity:2026-11-01"],
      ["2026-11-02T15:30:00Z", "activity:2026-11-02"],
      ["2027-03-13T14:30:00Z", "activity:2027-03-13"],
      ["2027-03-14T14:30:00Z", "activity:2027-03-14"],
      ["2027-03-15T14:30:00Z", "activity:2027-03-15"],
    ] as const) {
      expect(activitySlot(utc(at)).slotKey).toBe(key);
    }
  });

  it("labels the slot", () => {
    expect(activitySlot(utc("2026-10-14T14:00:00Z")).label).toBe("Oct 14 scan");
  });

  it("names the old am/pm keys of the same PT date", () => {
    expect(legacyActivitySlotKeys(utc("2026-10-15T06:30:00Z"))).toEqual([
      "activity:2026-10-14:am",
      "activity:2026-10-14:pm",
    ]);
  });
});

describe("scan days", () => {
  it("uses the PT weekday, not the UTC one", () => {
    expect(scanDayOf(utc("2026-10-14T14:00:00Z"))).toBe("wed");
    // Wed 22:00 PDT = Thu 05:00 UTC
    expect(scanDayOf(utc("2026-10-15T05:00:00Z"))).toBe("wed");
    expect(scanDayOf(utc("2026-10-18T20:00:00Z"))).toBe("sun");
    expect(isScanDay(utc("2026-10-15T05:00:00Z"), MWF)).toBe(true);
    expect(isScanDay(utc("2026-10-13T14:30:00Z"), MWF)).toBe(false);
    expect(isScanDay(utc("2026-10-13T14:30:00Z"), [...SCAN_DAYS])).toBe(true);
  });

  it("labels the days in week order", () => {
    expect(scanDaysLabel(["fri", "mon", "wed"])).toBe("Mon, Wed, Fri");
    expect(scanDaysLabel([...SCAN_DAYS])).toBe("every day");
  });
});

describe("activitySlotCronAt", () => {
  it("returns the 14:00 UTC cron instant of the PT date", () => {
    expect(iso(activitySlotCronAt(utc("2026-10-14T15:40:00Z")))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
    expect(iso(activitySlotCronAt(utc("2026-12-01T23:59:00Z")))).toBe(
      "2026-12-01T14:00:00.000Z",
    );
    // Wed 23:30 PDT: still Wednesday's cron
    expect(iso(activitySlotCronAt(utc("2026-10-15T06:30:00Z")))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
  });
});

describe("rosterSlot", () => {
  it("uses the ISO week in PT", () => {
    expect(rosterSlot(utc("2026-10-12T13:00:00Z")).slotKey).toBe(
      "roster:2026-W42",
    );
    // Sunday 23:00 PT is still the previous ISO week even though UTC is Monday.
    expect(rosterSlot(utc("2026-10-12T06:30:00Z")).slotKey).toBe(
      "roster:2026-W41",
    );
    expect(rosterSlot(utc("2027-01-01T20:00:00Z")).slotKey).toBe(
      "roster:2026-W53",
    );
  });
});

describe("next scan", () => {
  const vercel = { qstash: false, scanDays: MWF };
  const qstash = { qstash: true, scanDays: MWF };

  it("without QStash: the next 14:00 UTC cron on a scan day", () => {
    // Tue → Wed
    expect(iso(nextScheduledScanAt(utc("2026-10-13T15:00:00Z"), vercel))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
    // Wed before the cron → today
    expect(iso(nextScheduledScanAt(utc("2026-10-14T13:00:00Z"), vercel))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
    // Wed after the cron → Fri
    expect(iso(nextScheduledScanAt(utc("2026-10-14T14:30:00Z"), vercel))).toBe(
      "2026-10-16T14:00:00.000Z",
    );
    // Fri after the cron → Mon
    expect(iso(nextScheduledScanAt(utc("2026-10-16T20:00:00Z"), vercel))).toBe(
      "2026-10-19T14:00:00.000Z",
    );
    expect(nextScanLabel(utc("2026-10-13T15:00:00Z"), vercel)).toBe(
      "about Wed, Oct 14, 7 AM PT (may start up to an hour late)",
    );
    expect(nextScanShortLabel(utc("2026-10-14T13:00:00Z"), vercel)).toBe(
      "7 AM PT",
    );
  });

  it("with QStash in PDT: exactly 07:00 PT on a scan day", () => {
    // 07:00 PDT is 14:00 UTC, so QStash's exact call is first.
    expect(iso(nextScheduledScanAt(utc("2026-10-13T15:00:00Z"), qstash))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
    expect(nextScanLabel(utc("2026-10-13T15:00:00Z"), qstash)).toBe(
      "Wed, Oct 14, 7 AM PT",
    );
  });

  it("with QStash in PST: the 14:00 UTC cron (about 6 AM PT) runs first", () => {
    // 14:00 UTC is 06:00 PST, an hour before QStash's 07:00 PST call, which
    // then gets duplicate_slot.
    expect(iso(nextScheduledScanAt(utc("2026-12-01T16:00:00Z"), qstash))).toBe(
      "2026-12-02T14:00:00.000Z",
    );
    expect(nextScanLabel(utc("2026-12-01T16:00:00Z"), qstash)).toBe(
      "about Wed, Dec 2, 6 AM PT (may start up to an hour late)",
    );
    // Between the cron hour and the 07:00 call on a scan day: next scan day.
    expect(iso(nextScheduledScanAt(utc("2026-12-02T14:30:00Z"), qstash))).toBe(
      "2026-12-04T14:00:00.000Z",
    );
  });

  it("every day when all seven days are on", () => {
    const daily = { qstash: false, scanDays: [...SCAN_DAYS] };
    expect(iso(nextScheduledScanAt(utc("2026-10-13T15:00:00Z"), daily))).toBe(
      "2026-10-14T14:00:00.000Z",
    );
    expect(iso(nextScheduledScanAt(utc("2026-10-13T13:00:00Z"), daily))).toBe(
      "2026-10-13T14:00:00.000Z",
    );
  });

  it("across the fall DST change (PDT → PST)", () => {
    // Fri Oct 30 13:00 PDT → Mon Nov 2, now PST
    const now = utc("2026-10-30T20:00:00Z");
    // With QStash the 14:00 UTC cron (6 AM PST) now beats the 07:00 PST call.
    expect(iso(nextScheduledScanAt(now, qstash))).toBe(
      "2026-11-02T14:00:00.000Z",
    );
    expect(nextScanShortLabel(now, qstash)).toBe("Mon, Nov 2, 6 AM PT");
    expect(nextScanLabel(now, qstash)).toBe(
      "about Mon, Nov 2, 6 AM PT (may start up to an hour late)",
    );
    // Vercel's 14:00 UTC is 6 AM PST
    expect(iso(nextScheduledScanAt(now, vercel))).toBe(
      "2026-11-02T14:00:00.000Z",
    );
    expect(nextScanShortLabel(now, vercel)).toBe("Mon, Nov 2, 6 AM PT");
    // A Sunday scan day on the change day itself: already PST, so the
    // 14:00 UTC cron (06:00 PST) is first.
    const sunday = { qstash: true, scanDays: ["sun"] as ScanDay[] };
    expect(iso(nextScheduledScanAt(utc("2026-10-31T20:00:00Z"), sunday))).toBe(
      "2026-11-01T14:00:00.000Z",
    );
  });

  it("across the spring DST change (PST → PDT)", () => {
    // Fri Mar 12 12:00 PST → Mon Mar 15, now PDT
    const now = utc("2027-03-12T20:00:00Z");
    expect(iso(nextScheduledScanAt(now, qstash))).toBe(
      "2027-03-15T14:00:00.000Z",
    );
    expect(iso(nextScheduledScanAt(now, vercel))).toBe(
      "2027-03-15T14:00:00.000Z",
    );
    expect(nextScanShortLabel(now, vercel)).toBe("Mon, Mar 15, 7 AM PT");
    // Back in PDT, QStash's 07:00 call is exact again.
    expect(nextScanLabel(now, qstash)).toBe("Mon, Mar 15, 7 AM PT");
    const sunday = { qstash: true, scanDays: ["sun"] as ScanDay[] };
    expect(iso(nextScheduledScanAt(utc("2027-03-13T20:00:00Z"), sunday))).toBe(
      "2027-03-14T14:00:00.000Z",
    );
  });
});
