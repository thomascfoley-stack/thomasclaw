import { describe, expect, it } from "vitest";
import {
  buildCron,
  describeCron,
  isValidCron,
  parseCron,
} from "./cron-schedule";
import { SDR_LANE_CONFIG } from "./config";

describe("cron schedule", () => {
  it("round-trips every shipped lane schedule through the editor's shape", () => {
    for (const cfg of Object.values(SDR_LANE_CONFIG)) {
      const spec = parseCron(cfg.cron);
      expect(spec).not.toBeNull();
      expect(buildCron(spec!)).toBe(cfg.cron);
      expect(describeCron(cfg.cron)).toBe(cfg.scheduleLabel);
    }
  });

  it("builds a window from its fields and describes it", () => {
    const cron = buildCron({
      kind: "window",
      days: "daily",
      startHour: 7,
      endHour: 19,
      everyMinutes: 60,
      minuteOffset: 15,
    });
    expect(cron).toBe("15 7-19 * * *");
    expect(describeCron(cron)).toBe("Every day hourly, 7:15 AM to 7:15 PM PT");
    expect(
      buildCron({ kind: "once", days: "weekdays", hour: 16, minute: 5 }),
    ).toBe("5 16 * * 1-5");
    expect(describeCron("5 16 * * 1-5")).toBe("Weekdays 4:05 PM PT");
  });

  it("shows a hand-typed cron as it is when it fits neither shape", () => {
    expect(parseCron("0 9 1 * *")).toBeNull();
    expect(describeCron("0 9 1 * *")).toBe("0 9 1 * * (PT)");
    expect(parseCron("5,20 6-8 * * 1-5")).toBeNull();
  });

  it("accepts only five numeric fields croner can run", () => {
    expect(isValidCron("10,40 6-8 * * 1-5")).toBe(true);
    expect(isValidCron("*/15 6-8 * * 1-5")).toBe(true);
    expect(isValidCron("0 9 * * MON-FRI")).toBe(false);
    expect(isValidCron("0 0 9 * * *")).toBe(false);
    expect(isValidCron("@daily")).toBe(false);
    expect(isValidCron("99 9 * * *")).toBe(false);
  });
});
