import { describe, expect, it } from "vitest";
import {
  activitySlot,
  activitySlotCronAt,
  nextScanLabel,
  nextScanShortLabel,
  nextScheduledScanAt,
  rosterSlot,
} from "./scan-slots";

const utc = (iso: string) => new Date(iso);

describe("activitySlot", () => {
  it.each([
    // PDT (UTC-7): 14:00 UTC = 07:00, 22:00 UTC = 15:00
    ["2026-10-13T14:00:00Z", "activity:2026-10-13:am"],
    ["2026-10-13T14:59:59Z", "activity:2026-10-13:am"],
    ["2026-10-13T22:00:00Z", "activity:2026-10-13:pm"],
    ["2026-10-13T22:59:59Z", "activity:2026-10-13:pm"],
    // PST (UTC-8): 14:00 UTC = 06:00, 22:00 UTC = 14:00
    ["2026-12-01T14:00:00Z", "activity:2026-12-01:am"],
    ["2026-12-01T14:59:00Z", "activity:2026-12-01:am"],
    ["2026-12-01T22:00:00Z", "activity:2026-12-01:pm"],
    ["2026-12-01T22:59:00Z", "activity:2026-12-01:pm"],
  ])("%s → %s (Hobby drift within the hour)", (iso, key) => {
    expect(activitySlot(utc(iso)).slotKey).toBe(key);
  });

  it("QStash 07:00 / 15:00 PT give the same keys as the Vercel crons", () => {
    // 07:00 PDT = 14:00 UTC; 15:00 PST = 23:00 UTC
    expect(activitySlot(utc("2026-10-13T14:00:00Z")).slotKey).toBe(
      activitySlot(utc("2026-10-13T14:37:00Z")).slotKey,
    );
    expect(activitySlot(utc("2026-12-01T23:00:00Z")).slotKey).toBe(
      activitySlot(utc("2026-12-01T22:10:00Z")).slotKey,
    );
    expect(activitySlot(utc("2026-12-01T15:00:00Z")).slotKey).toBe(
      "activity:2026-12-01:am",
    );
  });

  it("is stable across both DST changes", () => {
    // DST ends 2026-11-01, starts 2027-03-14 (US).
    expect(activitySlot(utc("2026-10-31T14:30:00Z")).slotKey).toBe(
      "activity:2026-10-31:am",
    );
    expect(activitySlot(utc("2026-11-01T14:30:00Z")).slotKey).toBe(
      "activity:2026-11-01:am",
    );
    expect(activitySlot(utc("2026-11-02T22:30:00Z")).slotKey).toBe(
      "activity:2026-11-02:pm",
    );
    expect(activitySlot(utc("2027-03-13T22:30:00Z")).slotKey).toBe(
      "activity:2027-03-13:pm",
    );
    expect(activitySlot(utc("2027-03-14T14:30:00Z")).slotKey).toBe(
      "activity:2027-03-14:am",
    );
    expect(activitySlot(utc("2027-03-15T22:30:00Z")).slotKey).toBe(
      "activity:2027-03-15:pm",
    );
  });

  it("labels the slot", () => {
    expect(activitySlot(utc("2026-10-13T14:00:00Z")).label).toBe(
      "Oct 13 morning scan",
    );
    expect(activitySlot(utc("2026-10-13T22:00:00Z")).label).toBe(
      "Oct 13 afternoon scan",
    );
  });
});

describe("activitySlotCronAt", () => {
  it("returns the UTC cron instant of the slot", () => {
    expect(activitySlotCronAt(utc("2026-10-13T15:40:00Z")).toISOString()).toBe(
      "2026-10-13T14:00:00.000Z",
    );
    expect(activitySlotCronAt(utc("2026-12-01T23:59:00Z")).toISOString()).toBe(
      "2026-12-01T22:00:00.000Z",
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
  it("without QStash: the next 14:00 / 22:00 UTC cron", () => {
    expect(
      nextScheduledScanAt(utc("2026-10-13T15:00:00Z"), {
        qstash: false,
      }).toISOString(),
    ).toBe("2026-10-13T22:00:00.000Z");
    expect(
      nextScheduledScanAt(utc("2026-10-13T23:00:00Z"), {
        qstash: false,
      }).toISOString(),
    ).toBe("2026-10-14T14:00:00.000Z");
    expect(nextScanLabel(utc("2026-10-13T15:00:00Z"), { qstash: false })).toBe(
      "about 3 PM PT (may start up to an hour late)",
    );
  });

  it("with QStash: exact 07:00 / 15:00 PT", () => {
    expect(
      nextScheduledScanAt(utc("2026-12-01T16:00:00Z"), {
        qstash: true,
      }).toISOString(),
    ).toBe("2026-12-01T23:00:00.000Z");
    expect(nextScanLabel(utc("2026-12-01T16:00:00Z"), { qstash: true })).toBe(
      "3 PM PT",
    );
    expect(
      nextScanShortLabel(utc("2026-12-02T00:30:00Z"), { qstash: true }),
    ).toBe("Dec 2, 7 AM PT");
  });

  it("names the day when the next scan is on another PT day", () => {
    expect(
      nextScanShortLabel(utc("2026-10-14T06:00:00Z"), { qstash: false }),
    ).toBe("Oct 14, 7 AM PT");
  });
});
