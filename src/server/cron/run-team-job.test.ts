import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  jobFindUnique: vi.fn(),
  jobUpdateMany: vi.fn(),
  runCreate: vi.fn(),
  runUpdate: vi.fn(),
  transaction: vi.fn(),
  prepareAgentRun: vi.fn(),
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
  runStandup: vi.fn(),
  runWeeklyReview: vi.fn(),
}));

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "https://app.test", CRON_SECRET: "cron-secret" },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    cronJob: { findUnique: mocks.jobFindUnique, updateMany: mocks.jobUpdateMany },
    cronRun: { create: mocks.runCreate, update: mocks.runUpdate },
    $transaction: mocks.transaction,
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/api/routers/trustclaw/agent/generate-segment", () => ({
  generateSegment: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/agent/tools/cron-utils", () => ({
  computeNextRunSafe: () => new Date("2026-11-18T16:30:00.000Z"),
}));
vi.mock("~/server/clients/telegram", () => ({
  sendTelegramMessage: vi.fn(),
  sendTelegramMessageChunked: vi.fn(),
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: mocks.scheduleNextFire,
  cancelScheduledFire: mocks.cancelScheduledFire,
  publishSelfPost: vi.fn().mockResolvedValue(false),
}));
vi.mock("~/server/assistant/push/devices", () => ({
  notifyInstanceDevices: vi.fn(),
}));
vi.mock("~/server/assistant/access", () => ({
  canUserIdUseAssistant: vi.fn().mockResolvedValue(true),
}));
vi.mock("~/server/office/smoke-break/run", () => ({ runSmokeBreak: vi.fn() }));
vi.mock("~/server/office/spaces/smoke-break", () => ({
  runSpaceSmokeBreak: vi.fn(),
}));
vi.mock("~/server/agents/standup/run", () => ({ runStandup: mocks.runStandup }));
vi.mock("~/server/agents/review/run", () => ({
  runWeeklyReview: mocks.runWeeklyReview,
}));

import { runSingleCronJob } from "./run-single-job";

const job = (kind: string) => ({
  id: "job_1",
  instanceId: "inst_1",
  kind,
  spaceId: null,
  conversationId: null,
  expression: "30 8 * * 1-5",
  prompt: "Morning standup",
  timezone: "UTC",
  enabled: true,
  lockedAt: new Date("2026-11-17T16:30:00.000Z"),
  lockedBy: "inv_1",
  consecutiveFailures: 0,
  instance: { telegramChatId: null, userId: "user_1" },
});

type RunUpdate = {
  data: { status?: string; resultText?: string | null; error?: string };
};
const finalized = () =>
  (mocks.runUpdate.mock.calls as Array<[RunUpdate]>).find(
    ([arg]) => arg.data.status,
  )?.[0].data;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.runCreate.mockResolvedValue({ id: "run_1" });
  mocks.runUpdate.mockResolvedValue({});
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockResolvedValue([]);
});

const start = () =>
  runSingleCronJob({ jobId: "job_1", invocationId: "inv_1", trigger: "schedule" });

describe("team jobs in the cron runner", () => {
  it("runs the standup as its own session, not an agent run", async () => {
    mocks.jobFindUnique.mockResolvedValue(job("agent_standup"));
    mocks.runStandup.mockResolvedValue({
      summary: "Standup 2026-11-17: 2 reported.",
      inputTokens: 900,
      outputTokens: 40,
    });
    await start();
    expect(mocks.runStandup).toHaveBeenCalledTimes(1);
    const call = mocks.runStandup.mock.calls[0]?.[0] as {
      instanceId: string;
      deadlineAt: number;
    };
    expect(call.instanceId).toBe("inst_1");
    // One segment's budget, well under the function's 300s ceiling.
    expect(call.deadlineAt - Date.now()).toBeLessThanOrEqual(230_000);
    expect(mocks.runWeeklyReview).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(finalized()).toMatchObject({
      status: "succeeded",
      resultText: "Standup 2026-11-17: 2 reported.",
    });
    expect(mocks.scheduleNextFire).toHaveBeenCalled();
  });

  it("runs the weekly review for its kind", async () => {
    mocks.jobFindUnique.mockResolvedValue(job("agent_weekly_review"));
    mocks.runWeeklyReview.mockResolvedValue({
      summary: "Weekly review 2026-W47: 1 review written, 0 suggestions.",
      inputTokens: 4000,
      outputTokens: 600,
    });
    await start();
    expect(mocks.runWeeklyReview).toHaveBeenCalledTimes(1);
    expect(mocks.runStandup).not.toHaveBeenCalled();
    expect(finalized()?.status).toBe("succeeded");
  });

  it("records a failed session as a failed run", async () => {
    mocks.jobFindUnique.mockResolvedValue(job("agent_standup"));
    mocks.runStandup.mockRejectedValue(new Error("Instance not found"));
    await start();
    expect(finalized()).toMatchObject({
      status: "failed",
      error: "Instance not found",
    });
  });
});
