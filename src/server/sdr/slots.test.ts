import { describe, expect, it } from "vitest";
import { laneDefaults } from "./lane-settings";
import {
  catchUpSlot,
  currentSlot,
  nextSlot,
  qstashCron,
  slotKeyOf,
} from "./slots";

const email = laneDefaults("email_outbound");
const linkedin = laneDefaults("linkedin_outbound");
const watch = laneDefaults("reply_watch");
const report = laneDefaults("daily_report");

describe("slots", () => {
  it("maps a fire, a little late or a moment early, to its PT slot", () => {
    // 2026-11-04 06:10 PST = 14:10 UTC.
    const onTime = currentSlot(email, new Date("2026-11-04T14:10:01Z"));
    expect(onTime && slotKeyOf(onTime)).toBe("2026-11-04T06:10");
    const retried = currentSlot(email, new Date("2026-11-04T14:12:30Z"));
    expect(retried && slotKeyOf(retried)).toBe("2026-11-04T06:10");
    const early = currentSlot(email, new Date("2026-11-04T14:09:59Z"));
    expect(early && slotKeyOf(early)).toBe("2026-11-04T06:10");
  });

  it("follows Pacific time across the DST change", () => {
    // 2026-10-30 is PDT: 06:00 PDT = 13:00 UTC.
    const pdt = currentSlot(linkedin, new Date("2026-10-30T13:00:05Z"));
    expect(pdt && slotKeyOf(pdt)).toBe("2026-10-30T06:00");
    const pst = currentSlot(linkedin, new Date("2026-11-02T14:00:05Z"));
    expect(pst && slotKeyOf(pst)).toBe("2026-11-02T06:00");
  });

  it("lets the backstop catch up only today's missed slot inside the window", () => {
    const morning = catchUpSlot(email, new Date("2026-11-04T14:45:00Z"));
    expect(morning && slotKeyOf(morning)).toBe("2026-11-04T06:40");
    // The report's last slot is yesterday 09:45: not today, so not caught up.
    expect(catchUpSlot(report, new Date("2026-11-04T14:45:00Z"))).toBeNull();
    // The watch at 18:30 PT: last slot 18:15, inside 90 minutes.
    const late = catchUpSlot(watch, new Date("2026-11-05T02:30:00Z"));
    expect(late && slotKeyOf(late)).toBe("2026-11-04T18:15");
    // Weekend: no weekday slot today.
    expect(catchUpSlot(email, new Date("2026-11-07T15:00:00Z"))).toBeNull();
  });

  it("gives QStash a CRON_TZ schedule and the UI the next fire", () => {
    expect(qstashCron(report.cron)).toBe(
      "CRON_TZ=America/Los_Angeles 45 9 * * 1-5",
    );
    const next = nextSlot(report, new Date("2026-11-06T18:00:00Z"));
    expect(next && slotKeyOf(next)).toBe("2026-11-09T09:45");
  });

  it("follows a lane's own schedule when the command center changed it", () => {
    const custom = { cron: "0 12 * * *", catchUpMinutes: 60 };
    const next = nextSlot(custom, new Date("2026-11-07T15:00:00Z"));
    expect(next && slotKeyOf(next)).toBe("2026-11-07T12:00");
    expect(qstashCron(custom.cron)).toBe(
      "CRON_TZ=America/Los_Angeles 0 12 * * *",
    );
  });
});
