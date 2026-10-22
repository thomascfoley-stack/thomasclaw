import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/hydradb", () => ({
  hydraCollectionFor: (id: string) => id,
}));
vi.mock("./sync-runner", () => ({
  processPendingDeletes: vi.fn(),
  syncSource: vi.fn(),
}));

import { isSourceDue } from "./sync-due";

// Per-kind cadence (docs/knowledge-sync-plan.md 2.2): the daily cron takes
// everything, an hourly sweep only what its kind says is due.
describe("isSourceDue", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  it("is due when never synced or past the kind's cadence", () => {
    expect(isSourceDue({ kind: "gmail_mail", lastSyncedAt: null }, now)).toBe(
      true,
    );
    expect(
      isSourceDue(
        { kind: "gmail_mail", lastSyncedAt: new Date("2026-10-21T10:59:00Z") },
        now,
      ),
    ).toBe(true);
  });
  it("is not due inside the cadence, nor for an unknown kind", () => {
    expect(
      isSourceDue(
        {
          kind: "googlecalendar_events",
          lastSyncedAt: new Date("2026-10-21T11:30:00Z"),
        },
        now,
      ),
    ).toBe(false);
    expect(isSourceDue({ kind: "slack_whatever", lastSyncedAt: null }, now)).toBe(
      false,
    );
  });
});
