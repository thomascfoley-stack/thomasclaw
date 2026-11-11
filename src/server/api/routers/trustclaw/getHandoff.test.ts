import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  handoffFindFirst: vi.fn(),
  settleStaleHandoffs: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    agentHandoff: { findFirst: mocks.handoffFindFirst },
  },
}));
vi.mock("./agent/handoff/handoff-store", () => ({
  settleStaleHandoffs: mocks.settleStaleHandoffs,
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { HANDOFF_STALE_MS } from "./agent/handoff/handoff";
import { getHandoff } from "./getHandoff";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getHandoff }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const row = {
  id: "h1",
  title: "Chase Acme",
  brief: "Chase the Acme invoice.",
  status: "running",
  resultSummary: null,
  error: null,
  createdAt: new Date(),
  startedAt: new Date(),
  finishedAt: null,
  updatedAt: new Date(),
  from: { id: "from_1", title: "Chief of staff" },
  to: { id: "to_1", title: "Finance" },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.handoffFindFirst.mockResolvedValue(row);
  mocks.settleStaleHandoffs.mockResolvedValue(0);
});

describe("getHandoff", () => {
  it("returns the caller's own handoff", async () => {
    const handoff = await caller.getHandoff({ id: "h1" });
    expect(handoff).toMatchObject({
      id: "h1",
      status: "running",
      to: { id: "to_1", title: "Finance" },
    });
    expect(mocks.instanceFindUnique.mock.calls[0]?.[0]).toMatchObject({
      where: { userId: "user_1" },
    });
  });

  it("looks the handoff up inside the caller's account only", async () => {
    await caller.getHandoff({ id: "h1" });
    expect(mocks.handoffFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "h1", instanceId: "inst_1" },
    });
  });

  it("answers NOT_FOUND for another account's handoff, or with no account", async () => {
    mocks.handoffFindFirst.mockResolvedValue(null);
    await expect(caller.getHandoff({ id: "h_other" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    mocks.instanceFindUnique.mockResolvedValue(null);
    await expect(caller.getHandoff({ id: "h1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.handoffFindFirst).toHaveBeenCalledTimes(1);
  });

  it("closes a handoff whose run died, within the caller's account", async () => {
    const stale = {
      ...row,
      updatedAt: new Date(Date.now() - HANDOFF_STALE_MS - 1000),
    };
    mocks.handoffFindFirst
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce({ ...stale, status: "failed", error: "Stopped." });

    const handoff = await caller.getHandoff({ id: "h1" });

    expect(mocks.settleStaleHandoffs).toHaveBeenCalledWith({
      instanceId: "inst_1",
      toConversationId: "to_1",
    });
    expect(handoff.status).toBe("failed");
  });

  it("reads a status this build doesn't know as failed, never as running", async () => {
    mocks.handoffFindFirst.mockResolvedValue({ ...row, status: "paused" });
    expect((await caller.getHandoff({ id: "h1" })).status).toBe("failed");
    expect(mocks.settleStaleHandoffs).not.toHaveBeenCalled();
  });
});
