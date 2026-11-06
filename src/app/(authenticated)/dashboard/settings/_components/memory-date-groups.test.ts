import { describe, expect, it } from "vitest";
import dayjs from "~/lib/dayjs";
import { groupByDate } from "./memory-date-groups";

describe("groupByDate", () => {
  it("labels newest-first items into timeline sections", () => {
    const now = dayjs("2026-11-05T15:00:00").toDate();
    const at = (iso: string | null) => ({
      at: iso ? dayjs(iso).toDate() : null,
    });
    const items = [
      at("2026-11-05T09:00:00"),
      at("2026-11-04T23:00:00"),
      at("2026-11-01T10:00:00"),
      at("2026-10-20T10:00:00"),
      at("2026-09-01T10:00:00"),
      at(null),
    ];
    const groups = groupByDate(items, (i) => i.at, now);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ["Today", 1],
      ["Yesterday", 1],
      ["This week", 1],
      ["This month", 1],
      ["Earlier", 1],
      ["Undated", 1],
    ]);
  });
});
