import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  jobFindFirst: vi.fn(),
  jobUpdateMany: vi.fn(),
}));

vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    cronJob: {
      findFirst: mocks.jobFindFirst,
      updateMany: mocks.jobUpdateMany,
    },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import {
  computeNextRunAt,
  computeNextRunSafe,
} from "./agent/tools/cron-utils";
import { runCronJobOnce } from "./runCronJobOnce";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ runCronJobOnce }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const TIMEZONE = "America/Los_Angeles";
const YEARLY = "30 15 20 12 *";

function stored(changes: object = {}) {
  mocks.jobFindFirst.mockResolvedValue({
    id: "job_1",
    expression: YEARLY,
    timezone: TIMEZONE,
    prompt: "Remind me about the party",
    enabled: true,
    nextRunAt: computeNextRunAt(YEARLY, TIMEZONE),
    ...changes,
  });
}

function written() {
  return mocks.jobUpdateMany.mock.calls[0]![0] as {
    where: object;
    data: { expression: string };
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  stored();
});

describe("runCronJobOnce", () => {
  it("keeps the next run, in the task's timezone, and drops every later one", async () => {
    const next = computeNextRunAt(YEARLY, TIMEZONE);
    const { expression } = await caller.runCronJobOnce({ jobId: "job_1" });

    expect(expression).toMatch(/^\d{4}-12-20T15:30:00$/);
    expect(computeNextRunSafe(expression, TIMEZONE)).toEqual(next);
    expect(computeNextRunSafe(expression, TIMEZONE, next)).toBeNull();
    // Nothing but the schedule: the fire already queued stays the right one.
    expect(written().data).toEqual({ expression });
  });

  it("runs a task that is waiting to be retried at the retry, not next year", async () => {
    stored({ nextRunAt: new Date("2026-12-20T23:35:12.400Z") });
    const { expression } = await caller.runCronJobOnce({ jobId: "job_1" });
    expect(expression).toBe("2026-12-20T15:35:12");
  });

  it("leaves a paused task paused", async () => {
    stored({ enabled: false, nextRunAt: null });
    const job = await caller.runCronJobOnce({ jobId: "job_1" });
    expect(job.enabled).toBe(false);
    expect(job.expression).toMatch(/-12-20T15:30:00$/);
    expect(written().data).toEqual({ expression: job.expression });
  });

  // After a run the next one is a year on: the date read before it is over.
  it("refuses a task that is running, or ran since it was read", async () => {
    mocks.jobUpdateMany.mockResolvedValue({ count: 0 });
    await expect(caller.runCronJobOnce({ jobId: "job_1" })).rejects.toThrow(
      "This task is running or was just changed",
    );
    expect(written().where).toMatchObject({
      lockedAt: null,
      nextRunAt: computeNextRunAt(YEARLY, TIMEZONE),
    });
  });

  it.each(["0 9 * * 1", "0 9 1 * *", "2026-12-20T15:30:00"])(
    "refuses %s, which isn't yearly",
    async (expression) => {
      stored({ expression });
      await expect(caller.runCronJobOnce({ jobId: "job_1" })).rejects.toThrow(
        "every year",
      );
      expect(mocks.jobUpdateMany).not.toHaveBeenCalled();
    },
  );

  it("doesn't find another account's task", async () => {
    mocks.jobFindFirst.mockResolvedValue(null);
    await expect(caller.runCronJobOnce({ jobId: "job_2" })).rejects.toThrow(
      "not found",
    );
    expect(mocks.jobFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "job_2", instanceId: "inst_1" } }),
    );
    expect(mocks.jobUpdateMany).not.toHaveBeenCalled();
  });
});
