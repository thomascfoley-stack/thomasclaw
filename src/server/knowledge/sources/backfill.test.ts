import { describe, expect, it } from "vitest";
import {
  ALL_TIME_BACKFILL,
  backfillDays,
  backfillLabel,
  backfillSinceMs,
  widensBackfill,
} from "./sources.schema";

describe("backfill window", () => {
  const now = Date.parse("2026-11-05T12:00:00Z");

  it("accepts all time alongside the day windows", () => {
    expect(backfillDays.parse(ALL_TIME_BACKFILL)).toBe(0);
    expect(backfillDays.safeParse(365).success).toBe(false);
  });

  it("starts all time at the epoch and a day window that many days back", () => {
    expect(backfillSinceMs(now, ALL_TIME_BACKFILL)).toBe(0);
    expect(backfillSinceMs(now, 7)).toBe(now - 7 * 24 * 60 * 60 * 1000);
  });

  it("labels the window", () => {
    expect(backfillLabel(ALL_TIME_BACKFILL)).toBe("All time");
    expect(backfillLabel(30)).toBe("Last 30 days");
  });

  it("widens only to a longer window or to all time", () => {
    expect(widensBackfill(7, ALL_TIME_BACKFILL)).toBe(true);
    expect(widensBackfill(7, 90)).toBe(true);
    expect(widensBackfill(90, 7)).toBe(false);
    expect(widensBackfill(ALL_TIME_BACKFILL, 7)).toBe(false);
    expect(widensBackfill(ALL_TIME_BACKFILL, ALL_TIME_BACKFILL)).toBe(false);
  });
});
