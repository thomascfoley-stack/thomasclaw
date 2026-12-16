import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncOutcome } from "./sync-runner";

type GateUser = { email: string; emailVerified: boolean };
type SourceRow = {
  id: string;
  kind: string;
  lastSyncedAt: Date | null;
  instance: { user: GateUser };
};
const mocks = vi.hoisted(() => ({
  canUseSources: vi.fn<(user: GateUser | null | undefined) => boolean>(),
  findMany: vi.fn<(args: { take: number }) => Promise<SourceRow[]>>(),
  syncSource: vi.fn<(params: { sourceId: string }) => Promise<SyncOutcome>>(),
  isHydraConfigured: vi.fn(() => true),
}));
const canUseSources = mocks.canUseSources;
vi.mock("~/server/knowledge/sources/access", () => ({
  canUseSources: mocks.canUseSources,
}));
vi.mock("~/server/clients/db", () => ({
  db: { assistantSource: { findMany: mocks.findMany } },
}));
vi.mock("~/server/clients/hydradb", () => ({
  hydraCollectionFor: (id: string) => id,
  isHydraConfigured: mocks.isHydraConfigured,
}));
vi.mock("./sync-runner", () => ({
  processPendingDeletes: vi.fn(),
  syncSource: mocks.syncSource,
}));
vi.mock("./continue", () => ({
  syncSourceChained: mocks.syncSource,
}));

import {
  isSourceDue,
  pickSweepSources,
  syncDueAssistantSources,
} from "./sync-due";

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
    expect(
      isSourceDue({ kind: "slack_whatever", lastSyncedAt: null }, now),
    ).toBe(false);
  });
});

describe("pickSweepSources", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  const member = { email: "ana@hydradb.com", emailVerified: true };
  const removed = { email: "gone@example.com", emailVerified: true };
  const source = (id: string, user: GateUser, lastSyncedAt: Date | null) => ({
    id,
    kind: "gmail_mail",
    lastSyncedAt,
    instance: { user },
  });

  beforeEach(() => {
    canUseSources.mockReset();
    canUseSources.mockImplementation((user) => user?.email === member.email);
  });

  it("syncs only due sources of people the company gate lets in", () => {
    const picked = pickSweepSources(
      [
        source("gated", removed, null),
        source("due", member, null),
        source("fresh", member, new Date("2026-10-21T11:59:00Z")),
      ],
      now,
    );
    expect(picked.map((s) => s.id)).toEqual(["due"]);
  });

  it("doesn't let gated sources take every slot of the tick", () => {
    const gated = Array.from({ length: 60 }, (_, i) =>
      source(`gated_${i}`, removed, null),
    );
    const picked = pickSweepSources(
      [...gated, source("member", member, null)],
      now,
    );
    expect(picked.map((s) => s.id)).toEqual(["member"]);
  });

  it("caps a tick at 50 sources", () => {
    const due = Array.from({ length: 60 }, (_, i) =>
      source(`due_${i}`, member, null),
    );
    expect(pickSweepSources(due, now)).toHaveLength(50);
  });

  it("syncs nothing once the gate is off for everyone", () => {
    canUseSources.mockReturnValue(false);
    expect(pickSweepSources([source("due", member, null)], now)).toEqual([]);
  });
});

describe("syncDueAssistantSources", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  const row = (id: string, email: string): SourceRow => ({
    id,
    kind: "gmail_mail",
    lastSyncedAt: null,
    instance: { user: { email, emailVerified: true } },
  });

  it("never starts a sync for a source whose owner the gate leaves out", async () => {
    mocks.canUseSources.mockImplementation(
      (user) => user?.email === "ana@hydradb.com",
    );
    mocks.findMany
      .mockResolvedValueOnce([
        row("gated", "gone@example.com"),
        row("member", "ana@hydradb.com"),
      ])
      .mockResolvedValueOnce([]);
    mocks.syncSource.mockResolvedValue({
      status: "skipped",
      reason: "not_claimable",
    });

    await syncDueAssistantSources(
      now,
      Date.now() + 60_000,
      Date.now() + 120_000,
    );

    expect(mocks.syncSource).toHaveBeenCalledTimes(1);
    expect(mocks.syncSource.mock.calls[0]![0]).toMatchObject({
      sourceId: "member",
    });
    expect(mocks.findMany.mock.calls[0]![0].take).toBeGreaterThan(50);
  });

  it("leaves every source as it is on a site without HydraDB", async () => {
    mocks.findMany.mockClear();
    mocks.isHydraConfigured.mockReturnValueOnce(false);
    expect(await syncDueAssistantSources(now, Date.now(), Date.now())).toEqual({
      synced: 0,
      purged: 0,
    });
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
