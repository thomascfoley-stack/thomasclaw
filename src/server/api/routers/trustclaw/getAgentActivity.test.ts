import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  runFindMany: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: { findFirst: mocks.conversationFindFirst },
    cronRun: { findMany: mocks.runFindMany },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getAgentActivity } from "./getAgentActivity";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getAgentActivity }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

function run(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: "succeeded",
    trigger: "schedule",
    startedAt: new Date("2026-11-10T09:00:00Z"),
    finishedAt: new Date("2026-11-10T09:01:00Z"),
    error: null,
    resultText: "HEARTBEAT_OK",
    inputTokens: 1200,
    outputTokens: 30,
    job: { id: "hb", kind: "agent_heartbeat", prompt: "Heartbeat" },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindFirst.mockResolvedValue({ id: "lena" });
  mocks.runFindMany.mockResolvedValue([]);
});

describe("getAgentActivity", () => {
  it("reads only runs on the caller's instance for the agent's jobs", async () => {
    await caller.getAgentActivity({ conversationId: "lena", limit: 10 });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "lena", instanceId: "inst_1" },
    });
    expect(mocks.runFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", job: { conversationId: "lena" } },
      take: 11,
    });
  });

  it("returns nothing for another account's agent", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    const result = await caller.getAgentActivity({ conversationId: "theirs" });
    expect(result.items).toEqual([]);
    expect(mocks.runFindMany).not.toHaveBeenCalled();
  });

  it("describes runs and pages by cursor", async () => {
    mocks.runFindMany.mockResolvedValue([
      run("r1"),
      run("r2", {
        status: "failed",
        trigger: "retry",
        error: "Rate limited",
        resultText: null,
      }),
      run("r3"),
    ]);
    const page = await caller.getAgentActivity({
      conversationId: "lena",
      limit: 2,
    });
    expect(page.nextCursor).toBe("r3");
    expect(page.items).toEqual([
      expect.objectContaining({
        id: "r1",
        job: "Heartbeat",
        outcome: "quiet",
        summary: "Checked, nothing needed",
        tokens: 1230,
      }),
      expect.objectContaining({
        id: "r2",
        outcome: "failed",
        trigger: "retry",
        summary: "Rate limited",
      }),
    ]);

    await caller.getAgentActivity({ conversationId: "lena", cursor: "r3" });
    expect(mocks.runFindMany.mock.calls[1]?.[0]).toMatchObject({
      cursor: { id: "r3" },
      skip: 1,
    });
  });
});
