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
  fetch: vi.fn(),
  messageUpdateMany: vi.fn(),
  messageFindMany: vi.fn(),
  messageFindUnique: vi.fn(),
  messageUpdate: vi.fn(),
  messageCreate: vi.fn(),
  conversationFindFirst: vi.fn(),
  flagFindMany: vi.fn(),
  flagFindFirst: vi.fn(),
  flagCreate: vi.fn(),
  flagUpdateMany: vi.fn(),
  nextRun: vi.fn(),
  runFindUnique: vi.fn(),
  instanceFindUnique: vi.fn(),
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
      findMany: mocks.messageFindMany,
      findUnique: mocks.messageFindUnique,
      update: mocks.messageUpdate,
      create: mocks.messageCreate,
    },
    conversation: { findFirst: mocks.conversationFindFirst },
    agentFlag: {
      findMany: mocks.flagFindMany,
      findFirst: mocks.flagFindFirst,
      create: mocks.flagCreate,
      updateMany: mocks.flagUpdateMany,
    },
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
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
  computeNextRunSafe: mocks.nextRun,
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

import {
  AUTO_PAUSE_THRESHOLD,
  CRON_SEGMENT_ERRORS,
  continueCronJob,
  cronContinuePrompt,
  decideCronSegmentAction,
  handOffCronLock,
  runSingleCronJob,
} from "./run-single-job";
import { TRPCError } from "@trpc/server";
import type { SegmentEnd } from "~/server/api/routers/trustclaw/agent/run-segments";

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
  mocks.messageUpdateMany.mockResolvedValue({ count: 1 });
  mocks.flagUpdateMany.mockResolvedValue({ count: 1 });
  mocks.nextRun.mockReturnValue(new Date("2026-10-22T09:00:00.000Z"));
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
      recallQuery?: string;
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
      // Memory is searched with the task, not with the tags around it.
      expect(prepareArgs().userMessage).not.toBe(agentJob.prompt);
      expect(prepareArgs().recallQuery).toBe(agentJob.prompt);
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

    it("takes a failed heartbeat's error out of the thread", async () => {
      mocks.jobFindUnique.mockResolvedValue({ ...heartbeat, retryAttempt: 0 });
      mocks.messageFindMany.mockResolvedValue([]);
      mocks.generateSegment.mockResolvedValue(
        segmentOutcome({ kind: "done" }, "Something went wrong."),
      );

      await runSingleCronJob(params);

      expect(mocks.messageUpdateMany).toHaveBeenCalledWith({
        where: { id: "msg_1" },
        data: { messageType: "hidden" },
      });
      // The run still says what happened: Activity reads it.
      expect(finalizedRun()).toMatchObject({
        status: "failed",
        error: "Something went wrong.",
      });
    });
  });

  describe("one-time tasks", () => {
    const once = { ...job, expression: "2026-10-21T19:00:00" };
    const released = () =>
      (
        mocks.jobUpdateMany.mock.calls[0]![0] as {
          data: Record<string, unknown>;
        }
      ).data;

    it("switches itself off once it has run", async () => {
      mocks.jobFindUnique.mockResolvedValue(once);
      mocks.nextRun.mockReturnValue(null);
      mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

      await runSingleCronJob(params);

      expect(released()).toMatchObject({ enabled: false, nextRunAt: null });
    });

    it("keeps its turn when it was run by hand before its moment", async () => {
      mocks.jobFindUnique.mockResolvedValue(once);
      const at = new Date("2026-12-20T19:00:00.000Z");
      mocks.nextRun.mockReturnValue(at);
      mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

      await runSingleCronJob({ ...params, trigger: "manual" });

      expect(released()).toMatchObject({ nextRunAt: at });
      expect(released()).not.toHaveProperty("enabled");
    });

    it("keeps a new time it was given while it ran", async () => {
      const moved = "2026-12-21T09:00:00";
      const at = new Date("2026-12-21T09:00:00.000Z");
      mocks.jobFindUnique
        .mockResolvedValueOnce(once)
        .mockResolvedValue({ ...once, expression: moved });
      mocks.nextRun.mockImplementation((expression: string) =>
        expression === moved ? at : null,
      );
      mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

      await runSingleCronJob(params);

      expect(released()).toMatchObject({ nextRunAt: at });
      expect(released()).not.toHaveProperty("enabled");
    });

    it("is off after a failure too, since it has no next time", async () => {
      mocks.jobFindUnique.mockResolvedValue({ ...once, retryAttempt: 0 });
      mocks.nextRun.mockReturnValue(null);
      mocks.generateSegment.mockResolvedValue(
        segmentOutcome({ kind: "done" }, "Rate limited"),
      );

      await runSingleCronJob(params);

      expect(released()).toMatchObject({
        enabled: false,
        lastError: "Rate limited",
      });
    });

    it("leaves a repeating task on", async () => {
      mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

      await runSingleCronJob(params);

      expect(released()).not.toHaveProperty("enabled");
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
    queue: [
      { jobId: "job_2", scheduledFor: "2026-12-17T20:00:00.000Z" },
      { jobId: "job_3" },
    ],
  };

  function fetchBody(call: number): Record<string, unknown> {
    const init = mocks.fetch.mock.calls[call]![1] as RequestInit;
    return JSON.parse(init.body as string) as Record<string, unknown>;
  }

  // Every queued job, as the database has it.
  function jobsOfKind(kinds: Record<string, string> = {}) {
    mocks.jobFindUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          ...job,
          id: where.id,
          kind: kinds[where.id] ?? "task",
        }),
    );
  }

  const ranJobs = () =>
    mocks.runCreate.mock.calls.map(
      ([arg]) => (arg as { data: { jobId: string } }).data.jobId,
    );

  // A run that takes this long, on a clock the test moves.
  function runsTake(ms: number) {
    vi.useFakeTimers({ now: new Date("2026-12-17T20:00:05.000Z") });
    mocks.generateSegment.mockImplementation(() => {
      vi.setSystemTime(Date.now() + ms);
      return Promise.resolve(segmentOutcome({ kind: "done" }));
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs short jobs one after another without calling itself", async () => {
    jobsOfKind();
    let running = 0;
    let most = 0;
    mocks.generateSegment.mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return segmentOutcome({ kind: "done" });
    });

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_1", "job_2", "job_3"]);
    expect(most).toBe(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
    // Each with a lock taken anew, and only while it is still this sweep's.
    for (const id of ["job_2", "job_3"]) {
      expect(mocks.jobUpdateMany).toHaveBeenCalledWith({
        where: { id, lockedBy: "inv_1" },
        data: { lockedAt: expect.any(Date) as Date },
      });
    }
  });

  it("runs a shared job as the scheduled one it is", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T19:59:00.000Z") });
    jobsOfKind();
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob({ ...params, trigger: "manual" });

    expect(
      mocks.runCreate.mock.calls.map(
        ([arg]) => (arg as { data: { trigger: string } }).data.trigger,
      ),
    ).toEqual(["manual", "schedule", "schedule"]);
    // Its next time comes after the one it was claimed for.
    expect(mocks.nextRun).toHaveBeenCalledWith(
      job.expression,
      job.timezone,
      new Date("2026-12-17T20:00:00.000Z"),
    );
  });

  it("gives every job the time that is left of the invocation", async () => {
    jobsOfKind();
    runsTake(12_000);
    const startedAt = Date.now();
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob({
      ...params,
      queue: [...params.queue, { jobId: "job_4" }],
    });

    // Started at 0, 12 and 24 seconds; the fourth would start at 36.
    expect(ranJobs()).toEqual(["job_1", "job_2", "job_3"]);
    expect(
      mocks.generateSegment.mock.calls.map(
        ([arg]) => (arg as { invocationStartedAt: number }).invocationStartedAt,
      ),
    ).toEqual([startedAt, startedAt, startedAt]);
    expect(
      mocks.prepareAgentRun.mock.calls.map(
        ([arg]) => (arg as { invocationStartedAt: number }).invocationStartedAt,
      ),
    ).toEqual([startedAt, startedAt, startedAt]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(fetchBody(0)).toMatchObject({ jobId: "job_4", queue: [], calls: 2 });
  });

  it("starts the next job on its own after a long one", async () => {
    jobsOfKind();
    runsTake(30_000);
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(finalizedRunStatus()).toBe("succeeded");
    expect(ranJobs()).toEqual(["job_1"]);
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

  it.each([
    "office_smoke_break",
    "office_space_smoke_break",
    "agent_standup",
    "agent_weekly_review",
  ])("gives a %s an invocation of its own", async (kind) => {
    jobsOfKind({ job_2: kind });
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_1"]);
    expect(fetchBody(0)).toMatchObject({ jobId: "job_2" });
  });

  // What was written to the jobs that had to wait.
  const leftDue = () =>
    mocks.jobUpdateMany.mock.calls
      .map(([arg]) => arg as { where: { id: string }; data: object })
      .filter(
        ({ where, data }) =>
          where.id !== "job_1" && Object.hasOwn(data, "lockedBy"),
      );
  const unlocked = { lockedAt: null, lockedBy: null };
  const bothLeftDue = () => [
    // Only where the claim took the old time: a new one is kept.
    {
      where: { id: "job_2", lockedBy: "inv_1", nextRunAt: null },
      data: { ...unlocked, nextRunAt: new Date("2026-12-17T20:00:00.000Z") },
    },
    { where: { id: "job_2", lockedBy: "inv_1" }, data: unlocked },
    {
      where: { id: "job_3", lockedBy: "inv_1", nextRunAt: null },
      data: { ...unlocked, nextRunAt: new Date() },
    },
    { where: { id: "job_3", lockedBy: "inv_1" }, data: unlocked },
  ];

  it("leaves what is left due when the host ends the chain", async () => {
    jobsOfKind();
    runsTake(30_000);
    mocks.fetch.mockResolvedValue(new Response(null, { status: 508 }));

    await runSingleCronJob(params);

    // Asked once: every later call of this chain would be refused too.
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(leftDue()).toEqual(bothLeftDue());
  });

  it("starts queued jobs in the first four calls of a chain only", async () => {
    jobsOfKind();
    runsTake(30_000);
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob({ ...params, calls: 3 });
    expect(fetchBody(0)).toMatchObject({ jobId: "job_2", calls: 4 });
    expect(leftDue()).toEqual([]);

    await runSingleCronJob({ ...params, calls: 4 });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(leftDue()).toEqual(bothLeftDue());
  });

  it("still shares the fourth call, and tells a later segment its place", async () => {
    jobsOfKind();
    mocks.generateSegment
      .mockResolvedValueOnce(segmentOutcome({ kind: "done" }))
      .mockResolvedValue(segmentOutcome({ kind: "continue" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob({ ...params, calls: 4 });

    expect(ranJobs()).toEqual(["job_1", "job_2"]);
    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://app.test/api/cron/trustclaw/continue",
    );
    expect(fetchBody(0)).toMatchObject({
      jobId: "job_2",
      calls: 5,
      queue: [{ jobId: "job_3" }],
    });
  });

  it("shares no call past the fourth", async () => {
    jobsOfKind();
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob({ ...params, calls: 5 });

    expect(ranJobs()).toEqual(["job_1"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(leftDue()).toEqual(bothLeftDue());
  });

  it("starts a new count when QStash carries the next segment", async () => {
    jobsOfKind();
    mocks.publishSelfPost.mockResolvedValueOnce(true);
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );

    await runSingleCronJob({ ...params, calls: 3 });

    expect(mocks.publishSelfPost).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ calls: 1, segment: 2 }) as object,
      }),
    );
  });

  it("frees the other jobs when one can't be freed", async () => {
    jobsOfKind();
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.jobUpdateMany.mockImplementation(
      ({ where }: { where: { id: string; nextRunAt?: null } }) =>
        where.id === "job_2" && "nextRunAt" in where
          ? Promise.reject(new Error("database is away"))
          : Promise.resolve({ count: 1 }),
    );

    await runSingleCronJob({ ...params, calls: 5 });

    // job_2's write failed; job_3 was freed all the same.
    expect(leftDue().map(({ where }) => where.id)).toEqual([
      "job_2",
      "job_3",
      "job_3",
    ]);
  });

  it("moves a job refused for another reason to its next time", async () => {
    jobsOfKind();
    runsTake(30_000);
    const later = new Date("2026-12-17T21:00:00.000Z");
    mocks.nextRun.mockReturnValue(later);
    mocks.fetch
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob(params);

    expect(mocks.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "job_2", lockedBy: "inv_1" },
      data: { lockedAt: null, lockedBy: null, nextRunAt: later },
    });
    expect(fetchBody(1)).toMatchObject({ jobId: "job_3" });
  });

  it("starts the next job after a failed run too", async () => {
    jobsOfKind();
    mocks.generateSegment
      .mockResolvedValueOnce(
        segmentOutcome({ kind: "done" }, "Rate limit exceeded."),
      )
      .mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_1", "job_2", "job_3"]);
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
    jobsOfKind();
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
    // Paused while it waited.
    mocks.jobUpdateMany.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({ count: where.id === "job_2" ? 0 : 1 }),
    );

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_1"]);
    expect(fetchBody(0)).toMatchObject({ jobId: "job_3", queue: [] });
  });

  it("starts the next job when this one was taken over before it ran", async () => {
    mocks.jobFindUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          ...job,
          id: where.id,
          lockedBy: where.id === "job_1" ? "inv_other" : "inv_1",
        }),
    );
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_2", "job_3"]);
  });

  it("starts the next job when this one can't get a run row", async () => {
    jobsOfKind();
    mocks.runCreate.mockRejectedValueOnce(new Error("database is away"));
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_1", "job_2", "job_3"]);
    expect(mocks.generateSegment).toHaveBeenCalledTimes(2);
  });

  it("starts the next job when this one is switched off", async () => {
    jobsOfKind({ job_1: "office_smoke_break" });
    mocks.instanceFindUnique.mockResolvedValue({ smokeBreakEnabled: false });
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runSingleCronJob(params);

    expect(ranJobs()).toEqual(["job_2", "job_3"]);
  });

  it("leaves the order to the worker's queue when the worker runs it", async () => {
    jobsOfKind();
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runSingleCronJob({ ...params, continueInline: true });

    expect(ranJobs()).toEqual(["job_1"]);
    // Its call is the first of a chain, however often it makes one.
    expect(fetchBody(0)).toMatchObject({ jobId: "job_2", calls: 1 });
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

  it("answers in the chat when a task stops before it has a reply row", async () => {
    const reason = "Add an AI key in Settings to start chatting.";
    mocks.conversationFindFirst.mockResolvedValue({ id: "conv_sched" });
    mocks.prepareAgentRun.mockRejectedValue(
      new TRPCError({ code: "PRECONDITION_FAILED", message: reason }),
    );

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
    });

    expect(mocks.messageCreate).toHaveBeenCalledWith({
      data: {
        instanceId: "inst_1",
        conversationId: "conv_sched",
        role: "assistant",
        content: [{ type: "text", text: reason }],
        source: "cron",
      },
    });
    expect(finalizedRun()?.error).toBe(reason);
  });

  it("stays out of the chat when a heartbeat stops that early", async () => {
    mocks.jobFindUnique.mockResolvedValue({
      ...job,
      conversationId: "conv_lena",
      kind: "agent_heartbeat",
      retryAttempt: 0,
    });
    mocks.messageFindMany.mockResolvedValue([]);
    mocks.prepareAgentRun.mockRejectedValue(new Error("no key"));

    await runSingleCronJob({
      jobId: "job_1",
      invocationId: "inv_1",
      trigger: "schedule",
    });

    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(finalizedRunStatus()).toBe("failed");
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

  it("starts the account's next job when the run is over", async () => {
    const queue = [{ jobId: "job_2" }];
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    // A short last segment: in the same invocation.
    await continueCronJob({
      ...params,
      queue,
      calls: 2,
      invocationStartedAt: Date.now(),
    });
    expect(mocks.runCreate).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).not.toHaveBeenCalled();

    // A long one: in one of its own.
    await continueCronJob({
      ...params,
      queue,
      calls: 2,
      invocationStartedAt: Date.now() - 30_000,
    });
    expect(mocks.runCreate).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves the queue to the next sweep late in a chain", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await continueCronJob({
      ...params,
      queue: [{ jobId: "job_2" }],
      calls: 5,
      invocationStartedAt: Date.now(),
    });

    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "job_2", lockedBy: "inv_1" },
      data: { lockedAt: null, lockedBy: null },
    });
  });

  it("counts a segment's calls by its number when they weren't sent", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await continueCronJob({ ...params, segment: 3 });

    const init = mocks.fetch.mock.calls[0]![1] as RequestInit;
    expect(JSON.parse(init.body as string)).toMatchObject({
      segment: 4,
      calls: 4,
    });
  });

  it("starts the account's next job when it lost this one", async () => {
    mocks.jobFindUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          ...job,
          id: where.id,
          lockedBy: where.id === "job_1" ? "inv_other" : "inv_1",
        }),
    );
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await continueCronJob({
      ...params,
      queue: [{ jobId: "job_2" }],
      calls: 2,
      invocationStartedAt: Date.now(),
    });

    expect(mocks.runCreate).toHaveBeenCalledTimes(1);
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
    mocks.messageFindMany.mockResolvedValue([]);
  });

  it("does not retry a run that already sent something, and says why", async () => {
    mocks.jobFindUnique.mockResolvedValue(agentJob);
    mocks.messageFindMany.mockResolvedValue([
      {
        content: [
          {
            type: "dynamic-tool",
            toolName: "COMPOSIO_MULTI_EXECUTE_TOOL",
            state: "output-available",
            input: { tools: [{ tool_slug: "GMAIL_SEND_EMAIL" }] },
          },
        ],
      },
    ]);

    await runSingleCronJob(params);

    const write = jobWrite();
    expect(write.data).toMatchObject({
      retryAttempt: 0,
      consecutiveFailures: 1,
    });
    const flag = mocks.flagCreate.mock.calls[0]![0] as {
      data: { detail: string };
    };
    expect(flag.data.detail).toContain("already sent or changed something");
  });

  it("does not retry when its thread can't be read", async () => {
    mocks.jobFindUnique.mockResolvedValue(agentJob);
    mocks.messageFindMany.mockRejectedValue(new Error("db down"));

    await runSingleCronJob(params);

    expect(jobWrite().data).toMatchObject({ retryAttempt: 0 });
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
    // The earlier item says it runs again, which is no longer true.
    expect(mocks.flagUpdateMany.mock.calls[0]![0]).toMatchObject({
      where: {
        conversationId: "conv_lena",
        title: "Heartbeat check failed",
        resolvedAt: null,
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
