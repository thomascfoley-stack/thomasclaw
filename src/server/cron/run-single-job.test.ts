import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  jobFindUnique: vi.fn(),
  jobUpdateMany: vi.fn(),
  runCreate: vi.fn(),
  runUpdate: vi.fn(),
  runUpdateMany: vi.fn(),
  transaction: vi.fn(),
  prepareAgentRun: vi.fn(),
  generateSegment: vi.fn(),
  sendTelegramMessage: vi.fn(),
  sendTelegramMessageChunked: vi.fn(),
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
  publishSelfPost: vi.fn().mockResolvedValue(false),
  notifyInstanceDevices: vi.fn(),
  fetch: vi.fn(),
  messageUpdateMany: vi.fn(),
  messageFindUnique: vi.fn(),
  messageUpdate: vi.fn(),
  conversationFindFirst: vi.fn(),
  flagFindMany: vi.fn(),
  flagFindFirst: vi.fn(),
  flagCreate: vi.fn(),
  runFindUnique: vi.fn(),
  canUserIdUseAssistant: vi.fn<(userId: string) => Promise<boolean>>(),
}));

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "https://app.test", CRON_SECRET: "cron-secret" },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    cronJob: {
      findUnique: mocks.jobFindUnique,
      updateMany: mocks.jobUpdateMany,
    },
    cronRun: {
      create: mocks.runCreate,
      update: mocks.runUpdate,
      updateMany: mocks.runUpdateMany,
      findUnique: mocks.runFindUnique,
    },
    message: {
      updateMany: mocks.messageUpdateMany,
      findUnique: mocks.messageFindUnique,
      update: mocks.messageUpdate,
    },
    conversation: { findFirst: mocks.conversationFindFirst },
    agentFlag: {
      findMany: mocks.flagFindMany,
      findFirst: mocks.flagFindFirst,
      create: mocks.flagCreate,
    },
    $transaction: mocks.transaction,
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/api/routers/trustclaw/agent/generate-segment", () => ({
  generateSegment: mocks.generateSegment,
}));
vi.mock("~/server/api/routers/trustclaw/agent/tools/cron-utils", () => ({
  computeNextRunSafe: () => new Date("2026-10-22T09:00:00.000Z"),
}));
vi.mock("~/server/clients/telegram", () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
  sendTelegramMessageChunked: mocks.sendTelegramMessageChunked,
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: mocks.scheduleNextFire,
  cancelScheduledFire: mocks.cancelScheduledFire,
  publishSelfPost: mocks.publishSelfPost,
}));
vi.mock("~/server/assistant/push/devices", () => ({
  notifyInstanceDevices: mocks.notifyInstanceDevices,
}));
vi.mock("~/server/assistant/access", () => ({
  canUserIdUseAssistant: mocks.canUserIdUseAssistant,
}));

import {
  ASSISTANT_GATED_RUN_ERROR,
  AUTO_PAUSE_THRESHOLD,
  CRON_SEGMENT_ERRORS,
  continueCronJob,
  cronContinuePrompt,
  decideCronSegmentAction,
  handOffCronLock,
  runSingleCronJob,
} from "./run-single-job";
import type { SegmentEnd } from "~/server/api/routers/trustclaw/agent/run-segments";
import { ASSISTANT_BRIEF_JOB_KIND } from "~/server/assistant/brief/schedule";

const lockedAt = new Date("2026-10-21T19:00:00.000Z");

const job = {
  id: "job_1",
  instanceId: "inst_1",
  expression: "0 9 * * *",
  prompt: "Research all 109 rows",
  timezone: "UTC",
  enabled: true,
  lockedAt,
  lockedBy: "inv_1",
  consecutiveFailures: 0,
  instance: { telegramChatId: "chat_1", userId: "user_1" },
};

function segmentOutcome(end: SegmentEnd, errorMessage: string | null = null) {
  return {
    end,
    text: "Here's the report.",
    inputTokens: 100,
    outputTokens: 20,
    stopped: false,
    errorMessage,
  };
}

function prepared(conversationId = "conv_sched") {
  return {
    status: "ready",
    result: {
      agent: {},
      messages: [],
      conversationId,
      closeMcp: () => Promise.resolve(),
      assistantMessageId: "msg_1",
      canResume: true,
    },
  };
}

type RunUpdate = { data: { status?: string; error?: string } };

// The run row's finalize write (the one that sets a status).
function finalizedRun(): RunUpdate["data"] | undefined {
  const calls = mocks.runUpdate.mock.calls as Array<[RunUpdate]>;
  return calls.find(([arg]) => arg.data.status)?.[0].data;
}

function finalizedRunStatus(): string | undefined {
  return finalizedRun()?.status;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.jobFindUnique.mockResolvedValue(job);
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.runCreate.mockResolvedValue({ id: "run_1" });
  mocks.runUpdate.mockResolvedValue({});
  mocks.runUpdateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation((ops: Array<Promise<unknown>>) =>
    Promise.all(ops),
  );
  mocks.prepareAgentRun.mockResolvedValue(prepared());
  mocks.sendTelegramMessage.mockResolvedValue(undefined);
  mocks.sendTelegramMessageChunked.mockResolvedValue(undefined);
  mocks.scheduleNextFire.mockResolvedValue(undefined);
  mocks.cancelScheduledFire.mockResolvedValue(undefined);
  mocks.notifyInstanceDevices.mockResolvedValue({ sent: 1, revoked: 0 });
  mocks.canUserIdUseAssistant.mockResolvedValue(true);
  mocks.messageUpdateMany.mockResolvedValue({ count: 1 });
  mocks.flagFindMany.mockResolvedValue([]);
  mocks.conversationFindFirst.mockResolvedValue({
    id: "conv_lena",
    title: "Lena",
    agentRole: "EA",
    agentInstructions: "Watch my inbox.",
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decideCronSegmentAction", () => {
  it("finalizes a finished run as a success", () => {
    expect(decideCronSegmentAction(segmentOutcome({ kind: "done" }))).toEqual({
      kind: "succeed",
    });
  });

  it("hands a budget-cut run on", () => {
    expect(
      decideCronSegmentAction(segmentOutcome({ kind: "continue" })),
    ).toEqual({ kind: "continue" });
  });

  it("fails a run whose segment errored, even mid-task", () => {
    expect(
      decideCronSegmentAction(segmentOutcome({ kind: "done" }, "Rate limited")),
    ).toEqual({ kind: "fail", error: "Rate limited" });
  });

  it.each(["cap", "stalled", "noHistory"] as const)(
    "fails a chain that ended unfinished (%s)",
    (kind) => {
      expect(decideCronSegmentAction(segmentOutcome({ kind }))).toEqual({
        kind: "fail",
        error: CRON_SEGMENT_ERRORS[kind],
      });
    },
  );
});

describe("handOffCronLock", () => {
  it("re-stamps the lock only from the handing-off segment's stamp", async () => {
    const next = await handOffCronLock("job_1", "inv_1", lockedAt);

    expect(next).toBeInstanceOf(Date);
    expect(mocks.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "job_1", lockedBy: "inv_1", lockedAt },
      data: { lockedAt: next },
    });
  });

  it("refuses when the lock moved on", async () => {
    mocks.jobUpdateMany.mockResolvedValue({ count: 0 });

    expect(await handOffCronLock("job_1", "inv_1", lockedAt)).toBeNull();
  });
});

describe("runSingleCronJob", () => {
  const params = {
    jobId: "job_1",
    invocationId: "inv_1",
    trigger: "schedule" as const,
  };

  it("skips a job whose lock isn't ours", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...job, lockedBy: "inv_other" });

    await runSingleCronJob(params);

    expect(mocks.runCreate).not.toHaveBeenCalled();
  });

  it("finalizes and delivers on the last segment", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("succeeded");
    expect(mocks.sendTelegramMessageChunked).toHaveBeenCalledWith(
      "chat_1",
      "Here's the report.",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.notifyInstanceDevices).not.toHaveBeenCalled();
  });

  describe("agent-owned jobs", () => {
    const agentJob = { ...job, conversationId: "conv_lena" };
    const heartbeat = { ...agentJob, kind: "agent_heartbeat" };
    type Prepare = {
      conversationId?: string;
      dedicatedConversationTitle?: string;
      heartbeat?: boolean;
      userMessage: string;
      userMessageType?: string;
    };
    const prepareArgs = () =>
      (mocks.prepareAgentRun.mock.calls as Array<[Prepare]>)[0]![0];

    it("runs an agent's task in the agent's own thread", async () => {
      mocks.jobFindUnique.mockResolvedValue(agentJob);
      mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

      await runSingleCronJob(params);

      expect(mocks.conversationFindFirst.mock.calls[0]![0]).toMatchObject({
        where: { id: "conv_lena", instanceId: "inst_1" },
      });
      expect(prepareArgs().conversationId).toBe("conv_lena");
      expect(prepareArgs().dedicatedConversationTitle).toBeUndefined();
      expect(prepareArgs().heartbeat).toBe(false);
      expect(finalizedRunStatus()).toBe("succeeded");
    });

    it("fails a task whose agent is gone instead of running it elsewhere", async () => {
      mocks.jobFindUnique.mockResolvedValue(agentJob);
      mocks.conversationFindFirst.mockResolvedValue(null);

      await runSingleCronJob(params);

      expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
      expect(finalizedRunStatus()).toBe("failed");
    });

    it("runs a heartbeat as a hidden, write-held check that names open flags", async () => {
      mocks.jobFindUnique.mockResolvedValue(heartbeat);
      mocks.flagFindMany.mockResolvedValue([{ title: "Reply to DJ" }]);
      mocks.generateSegment.mockResolvedValue({
        ...segmentOutcome({ kind: "done" }),
        text: "HEARTBEAT_OK",
      });

      await runSingleCronJob(params);

      const args = prepareArgs();
      expect(args.heartbeat).toBe(true);
      expect(args.userMessageType).toBe("hidden");
      expect(args.userMessage).toContain("<agent-heartbeat>");
      expect(args.userMessage).toContain("Watch my inbox.");
      expect(args.userMessage).toContain("Reply to DJ");
    });

    it("hides a quiet heartbeat's reply and never sends it to Telegram", async () => {
      mocks.jobFindUnique.mockResolvedValue(heartbeat);
      mocks.generateSegment.mockResolvedValue({
        ...segmentOutcome({ kind: "done" }),
        text: "HEARTBEAT_OK",
      });

      await runSingleCronJob(params);

      expect(mocks.messageUpdateMany).toHaveBeenCalledWith({
        where: { id: "msg_1" },
        data: { messageType: "hidden" },
      });
      expect(mocks.sendTelegramMessageChunked).not.toHaveBeenCalled();
      expect(finalizedRunStatus()).toBe("succeeded");
    });

    it("keeps a heartbeat's reply in the thread when it found something", async () => {
      mocks.jobFindUnique.mockResolvedValue(heartbeat);
      mocks.generateSegment.mockResolvedValue({
        ...segmentOutcome({ kind: "done" }),
        text: "Two emails need you. I flagged both.",
      });

      await runSingleCronJob(params);

      expect(mocks.messageUpdateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { messageType: "hidden" } }),
      );
      expect(mocks.sendTelegramMessageChunked).not.toHaveBeenCalled();
    });
  });

  it("pushes a content-free notice when the daily brief is done", async () => {
    mocks.jobFindUnique.mockResolvedValue({
      ...job,
      kind: ASSISTANT_BRIEF_JOB_KIND,
    });
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("succeeded");
    expect(mocks.notifyInstanceDevices).toHaveBeenCalledWith("inst_1", {
      title: "Your daily brief is ready",
      body: "Open your Assistant to read it.",
      url: "/",
    });
  });

  it("hands a budget-cut run to the continue route and keeps the run open", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.test/api/cron/trustclaw/continue");
    expect(JSON.parse(init.body as string)).toMatchObject({
      jobId: "job_1",
      invocationId: "inv_1",
      runId: "run_1",
      conversationId: "conv_sched",
      lockedAt: lockedAt.toISOString(),
      segment: 2,
    });
    expect(finalizedRunStatus()).toBeUndefined();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sendTelegramMessageChunked).not.toHaveBeenCalled();
    // The segment's tokens are banked on the open run row.
    expect(mocks.runUpdate).toHaveBeenCalledWith({
      where: { id: "run_1" },
      data: {
        inputTokens: { increment: 100 },
        outputTokens: { increment: 20 },
      },
    });
  });

  it("closes the run without touching the job when the lock was lost", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 409 }));

    await runSingleCronJob(params);

    expect(mocks.runUpdateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: "run_1", status: "running" },
      data: { status: "failed" },
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("treats a timed-out handoff that re-stamped the lock as handed off", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockRejectedValue(new Error("timeout"));
    mocks.jobFindUnique.mockResolvedValueOnce(job).mockResolvedValueOnce({
      lockedBy: "inv_1",
      lockedAt: new Date("2026-10-21T19:04:00.000Z"),
    });

    await runSingleCronJob(params);

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.runUpdateMany).not.toHaveBeenCalled();
  });

  it("fails the run when the handoff never landed", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockRejectedValue(new Error("timeout"));
    mocks.jobFindUnique
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce({ lockedBy: "inv_1", lockedAt });

    await runSingleCronJob(params);

    expect(finalizedRun()).toMatchObject({
      status: "failed",
      error: CRON_SEGMENT_ERRORS.handoffFailed,
    });
  });

  it("counts an unfinished chain toward auto-pause", async () => {
    mocks.jobFindUnique.mockResolvedValue({
      ...job,
      consecutiveFailures: AUTO_PAUSE_THRESHOLD - 1,
    });
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "cap" }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("failed");
    expect(mocks.jobUpdateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: "job_1", lockedBy: "inv_1" },
      data: { enabled: false, lockedBy: null },
    });
    expect(mocks.cancelScheduledFire).toHaveBeenCalledWith("job_1");
  });

  it("runs every segment in-process on the worker", async () => {
    mocks.generateSegment
      .mockResolvedValueOnce(segmentOutcome({ kind: "continue" }))
      .mockResolvedValueOnce(segmentOutcome({ kind: "done" }));

    await runSingleCronJob({ ...params, continueInline: true });

    expect(mocks.fetch).not.toHaveBeenCalled();
    const handoff = mocks.jobUpdateMany.mock.calls[0]![0] as {
      where: object;
      data: { lockedAt: Date };
    };
    expect(handoff.where).toEqual({
      id: "job_1",
      lockedBy: "inv_1",
      lockedAt,
    });
    expect(handoff.data.lockedAt).toBeInstanceOf(Date);
    expect(mocks.prepareAgentRun).toHaveBeenCalledTimes(2);
    expect(mocks.prepareAgentRun.mock.calls[1]![0]).toMatchObject({
      userMessage: cronContinuePrompt(job.prompt),
      userMessageType: "hidden",
      recallQuery: job.prompt,
      conversationId: "conv_sched",
    });
    expect(mocks.generateSegment.mock.calls[1]![0]).toMatchObject({
      segment: 2,
    });
    expect(finalizedRunStatus()).toBe("succeeded");
  });
});

describe("runSingleCronJob with other jobs of the account queued", () => {
  const params = {
    jobId: "job_1",
    invocationId: "inv_1",
    trigger: "schedule" as const,
    queue: [{ jobId: "job_2" }, { jobId: "job_3" }],
  };

  function fetchBody(call: number): Record<string, unknown> {
    const init = mocks.fetch.mock.calls[call]![1] as RequestInit;
    return JSON.parse(init.body as string) as Record<string, unknown>;
  }

  it("starts the next job once this run has finished", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("succeeded");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://app.test/api/cron/trustclaw/execute",
    );
    expect(fetchBody(0)).toMatchObject({
      jobId: "job_2",
      invocationId: "inv_1",
      queue: [{ jobId: "job_3" }],
    });
  });

  it("starts the next job after a failed run too", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "done" }, "Rate limit exceeded."),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("failed");
    expect(fetchBody(0)).toMatchObject({ jobId: "job_2" });
  });

  it("carries the queue to the next segment instead of starting it", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://app.test/api/cron/trustclaw/continue",
    );
    expect(fetchBody(0)).toMatchObject({ queue: params.queue });
  });

  it("skips a queued job it no longer holds and starts the one after", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
    // The finalize release, then job_2's re-stamp (paused meanwhile), then
    // job_3's.
    mocks.jobUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    await runSingleCronJob(params);

    expect(fetchBody(0)).toMatchObject({ jobId: "job_3", queue: [] });
  });

  it("starts the next job when this one was taken over before it ran", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...job, lockedBy: "inv_other" });
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(fetchBody(0)).toMatchObject({ jobId: "job_2" });
  });
});

describe("runSingleCronJob failure notes", () => {
  it("says why in the reply row when the chain ends unfinished", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "stalled" }),
    );

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
    });

    expect(mocks.messageUpdateMany).toHaveBeenCalledWith({
      where: { id: "msg_1", content: { equals: [] } },
      data: {
        content: [{ type: "text", text: CRON_SEGMENT_ERRORS.stalled }],
      },
    });
  });
});

describe("runSingleCronJob for the Assistant daily brief", () => {
  it("keeps every segment in the Assistant thread", async () => {
    mocks.jobFindUnique.mockResolvedValue({
      ...job,
      kind: ASSISTANT_BRIEF_JOB_KIND,
    });
    mocks.prepareAgentRun.mockResolvedValue(prepared("conv_assistant"));
    mocks.generateSegment
      .mockResolvedValueOnce(segmentOutcome({ kind: "continue" }))
      .mockResolvedValueOnce(segmentOutcome({ kind: "done" }));

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
      continueInline: true,
    });

    const [first, second] = mocks.prepareAgentRun.mock.calls.map(
      ([arg]) => arg as Record<string, string>,
    );
    expect(first).toMatchObject({ dedicatedConversationKind: "assistant" });
    expect(first).not.toHaveProperty("dedicatedConversationTitle");
    expect(second).toMatchObject({
      dedicatedConversationKind: "assistant",
      conversationId: "conv_assistant",
    });
  });
});

describe("runSingleCronJob when the Assistant gate is closed", () => {
  const briefJob = { ...job, kind: ASSISTANT_BRIEF_JOB_KIND };
  const nextFire = new Date("2026-10-22T09:00:00.000Z");

  type JobRelease = { where: object; data: Record<string, unknown> };
  function jobRelease(): JobRelease | undefined {
    return (mocks.jobUpdateMany.mock.calls as Array<[JobRelease]>)[0]?.[0];
  }

  beforeEach(() => {
    mocks.jobFindUnique.mockResolvedValue(briefJob);
    mocks.canUserIdUseAssistant.mockResolvedValue(false);
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
  });

  it("skips the brief quietly and keeps it scheduled", async () => {
    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
      queue: [{ jobId: "job_2" }],
    });

    expect(mocks.canUserIdUseAssistant).toHaveBeenCalledWith("user_1");
    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    // Lock freed and moved to the next occurrence; the failure streak, last
    // run and last error are untouched, and the job stays enabled.
    expect(jobRelease()).toEqual({
      where: { id: "job_1", lockedBy: "inv_1" },
      data: { lockedAt: null, lockedBy: null, nextRunAt: nextFire },
    });
    expect(mocks.scheduleNextFire).toHaveBeenCalledWith("job_1", nextFire);
    expect(mocks.cancelScheduledFire).not.toHaveBeenCalled();
    // The account's next job still starts.
    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://app.test/api/cron/trustclaw/execute",
    );
  });

  it("doesn't re-arm a paused brief that was run by hand", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...briefJob, enabled: false });

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "manual",
    });

    expect(jobRelease()?.data).toEqual({
      lockedAt: null,
      lockedBy: null,
      nextRunAt: null,
    });
    expect(mocks.scheduleNextFire).not.toHaveBeenCalled();
  });

  it("fails closed when the access check itself fails", async () => {
    mocks.canUserIdUseAssistant.mockRejectedValue(new Error("db down"));

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
    });

    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
  });

  it("never checks the gate for other jobs", async () => {
    mocks.jobFindUnique.mockResolvedValue(job);
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
    });

    expect(mocks.canUserIdUseAssistant).not.toHaveBeenCalled();
    expect(finalizedRunStatus()).toBe("succeeded");
  });

  it("stops a brief between segments without counting a failure", async () => {
    await continueCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      runId: "run_1",
      now: new Date("2026-10-21T18:59:00.000Z"),
      lockedAt,
      segment: 2,
      conversationId: "conv_assistant",
      invocationStartedAt: Date.now(),
    });

    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(mocks.runUpdateMany).toHaveBeenCalledWith({
      where: { id: "run_1", status: "running" },
      data: expect.objectContaining({
        status: "failed",
        error: ASSISTANT_GATED_RUN_ERROR,
      }) as object,
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(jobRelease()?.data).toEqual({
      lockedAt: null,
      lockedBy: null,
      nextRunAt: nextFire,
    });
  });

  it("stops a brief between in-process segments on the worker", async () => {
    mocks.canUserIdUseAssistant
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
      continueInline: true,
    });

    expect(mocks.prepareAgentRun).toHaveBeenCalledTimes(1);
    expect(mocks.runUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          error: ASSISTANT_GATED_RUN_ERROR,
        }) as object,
      }),
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("continueCronJob", () => {
  const params = {
    jobId: "job_1",
    invocationId: "inv_1",
    runId: "run_1",
    now: new Date("2026-10-21T18:59:00.000Z"),
    lockedAt,
    segment: 3,
    conversationId: "conv_sched",
    invocationStartedAt: Date.now(),
  };

  it("resumes the run from the persisted transcript", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await continueCronJob(params);

    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessageType: "hidden",
        conversationId: "conv_sched",
        source: "cron",
      }),
    );
    expect(finalizedRunStatus()).toBe("succeeded");
  });

  it("closes the run when the lock changed hands before it started", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...job, lockedBy: null });

    await continueCronJob(params);

    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(mocks.runUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "run_1", status: "running" } }),
    );
  });
});

describe("an agent's job that fails", () => {
  const params = {
    jobId: "job_1",
    invocationId: "inv_1",
    trigger: "schedule" as const,
  };
  const agentJob = {
    ...job,
    conversationId: "conv_lena",
    kind: "agent",
    retryAttempt: 0,
  };
  type JobWrite = { where: object; data: Record<string, unknown> };
  const jobWrite = () => mocks.jobUpdateMany.mock.calls[0]![0] as JobWrite;

  beforeEach(() => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "done" }, "Rate limit exceeded."),
    );
    mocks.runFindUnique.mockResolvedValue({ trigger: "schedule" });
    mocks.flagFindFirst.mockResolvedValue(null);
    mocks.flagCreate.mockResolvedValue({ id: "flag_1" });
  });

  it("retries in a few minutes without counting toward auto-pause", async () => {
    mocks.jobFindUnique.mockResolvedValue(agentJob);
    const before = Date.now();

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("failed");
    const write = jobWrite();
    expect(write.where).toEqual({ id: "job_1", lockedBy: "inv_1" });
    expect(write.data).toMatchObject({
      retryAttempt: 1,
      lockedBy: null,
      lastError: "Rate limit exceeded.",
    });
    expect(write.data).not.toHaveProperty("consecutiveFailures");
    expect(write.data).not.toHaveProperty("enabled");
    const retryAt = write.data.nextRunAt as Date;
    expect(retryAt.getTime()).toBeGreaterThanOrEqual(before + 4 * 60_000);
    expect(retryAt.getTime()).toBeLessThanOrEqual(Date.now() + 6 * 60_000);
    expect(mocks.scheduleNextFire).toHaveBeenCalledWith("job_1", retryAt);
    expect(mocks.flagCreate).not.toHaveBeenCalled();
  });

  it("records the run a pending retry fires as a retry", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...agentJob, retryAttempt: 1 });
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(mocks.runCreate.mock.calls[0]![0]).toMatchObject({
      data: { trigger: "retry" },
    });
    expect(jobWrite().data).toMatchObject({
      retryAttempt: 0,
      consecutiveFailures: 0,
    });
  });

  it("counts the failure and flags the agent once its retries are spent", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...agentJob, retryAttempt: 2 });

    await runSingleCronJob(params);

    expect(jobWrite().data).toMatchObject({
      consecutiveFailures: 1,
      retryAttempt: 0,
    });
    expect(mocks.flagFindFirst.mock.calls[0]![0]).toMatchObject({
      where: {
        conversationId: "conv_lena",
        resolvedAt: null,
        title: `Task failed: ${job.prompt}`,
      },
    });
    expect(mocks.flagCreate.mock.calls[0]![0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "conv_lena",
        title: `Task failed: ${job.prompt}`,
      },
    });
    const flagged = mocks.flagCreate.mock.calls[0]![0] as {
      data: { detail: string };
    };
    expect(flagged.data.detail).toContain("Rate limit exceeded.");
  });

  it("flags an auto-paused heartbeat under its agent", async () => {
    mocks.jobFindUnique.mockResolvedValue({
      ...agentJob,
      kind: "agent_heartbeat",
      retryAttempt: 2,
      consecutiveFailures: AUTO_PAUSE_THRESHOLD - 1,
    });

    await runSingleCronJob(params);

    expect(jobWrite().data).toMatchObject({ enabled: false });
    expect(mocks.cancelScheduledFire).toHaveBeenCalledWith("job_1");
    expect(mocks.flagCreate.mock.calls[0]![0]).toMatchObject({
      data: {
        title: `Heartbeat paused after ${AUTO_PAUSE_THRESHOLD} failed checks`,
      },
    });
  });

  it("doesn't raise the same open flag twice", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...agentJob, retryAttempt: 2 });
    mocks.flagFindFirst.mockResolvedValue({ id: "flag_0" });

    await runSingleCronJob(params);

    expect(mocks.flagCreate).not.toHaveBeenCalled();
  });

  it("never retries a run started by hand", async () => {
    mocks.jobFindUnique.mockResolvedValue(agentJob);
    mocks.runFindUnique.mockResolvedValue({ trigger: "manual" });

    await runSingleCronJob({ ...params, trigger: "manual" });

    expect(jobWrite().data).toMatchObject({
      consecutiveFailures: 1,
      retryAttempt: 0,
    });
    expect(mocks.flagCreate).toHaveBeenCalledTimes(1);
  });

  it("never retries or flags a job that belongs to no agent", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...job, retryAttempt: 0 });

    await runSingleCronJob(params);

    expect(jobWrite().data).toMatchObject({ consecutiveFailures: 1 });
    expect(mocks.runFindUnique).not.toHaveBeenCalled();
    expect(mocks.flagCreate).not.toHaveBeenCalled();
  });

  it("refuses to run a deleted agent's job and leaves its inbox alone", async () => {
    mocks.jobFindUnique.mockResolvedValue({ ...agentJob, retryAttempt: 2 });
    mocks.conversationFindFirst.mockImplementation(
      ({ where }: { where: { deletedAt?: null } }) =>
        Promise.resolve(
          "deletedAt" in where
            ? null
            : {
                id: "conv_lena",
                title: "Lena",
                agentRole: null,
                agentInstructions: null,
                deletedAt: new Date(),
              },
        ),
    );

    await runSingleCronJob(params);

    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(finalizedRun()?.error).toContain("agent was deleted");
    expect(mocks.flagCreate).not.toHaveBeenCalled();
  });
});
