import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    cronJob: {
      findFirst: mocks.findFirst,
      update: mocks.update,
      create: mocks.create,
    },
  },
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: mocks.scheduleNextFire,
  cancelScheduledFire: mocks.cancelScheduledFire,
}));
vi.mock("../../activity-memory", () => ({ recordActivity: vi.fn() }));

import { createScheduleTool } from "./schedule";
import { scheduleSchema } from "./schedule.schema";

const job = {
  id: "job-1",
  instanceId: "inst-1",
  expression: "0 8 * * *",
  prompt: "Morning summary",
  timezone: "UTC",
  enabled: true,
};

function run(input: Record<string, string | undefined>) {
  const tool = createScheduleTool("inst-1", "UTC");
  if (!tool.execute) throw new Error("schedule tool has no execute");
  return tool.execute(
    { action: "list", ...input } as Parameters<typeof tool.execute>[0],
    { toolCallId: "t", messages: [] },
  );
}

describe("schedule tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cancelScheduledFire.mockResolvedValue(undefined);
    mocks.scheduleNextFire.mockResolvedValue(undefined);
  });

  it("pauses a job, clears its next run and cancels the pending fire", async () => {
    mocks.findFirst.mockResolvedValue(job);
    mocks.update.mockResolvedValue({ id: "job-1", enabled: false, nextRunAt: null });

    const result = await run({ action: "pause", jobId: "job-1" });

    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { id: "job-1", instanceId: "inst-1" },
    });
    expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
      data: { enabled: false, nextRunAt: null },
    });
    expect(mocks.cancelScheduledFire).toHaveBeenCalledWith("job-1");
    expect(result).toMatchObject({ paused: true, jobId: "job-1", enabled: false });
  });

  it("resumes a job with a fresh next run", async () => {
    mocks.findFirst.mockResolvedValue({ ...job, enabled: false });
    const nextRunAt = new Date("2030-01-01T08:00:00Z");
    mocks.update.mockResolvedValue({ id: "job-1", enabled: true, nextRunAt });

    const result = await run({ action: "resume", jobId: "job-1" });

    expect(mocks.scheduleNextFire).toHaveBeenCalledWith("job-1", nextRunAt);
    expect(result).toMatchObject({ resumed: true, enabled: true });
  });

  it("refuses to touch another instance's job", async () => {
    mocks.findFirst.mockResolvedValue(null);

    const result = await run({ action: "pause", jobId: "someone-elses" });

    expect(result).toEqual({ error: "Job not found" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an update with an invalid expression", async () => {
    mocks.findFirst.mockResolvedValue(job);

    const result = await run({
      action: "update",
      jobId: "job-1",
      expression: "not a cron",
    });

    expect(result).toEqual({ error: "Invalid cron expression" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("updates the prompt and reports the previous values", async () => {
    mocks.findFirst.mockResolvedValue(job);
    mocks.update.mockResolvedValue({
      ...job,
      prompt: "Evening summary",
      nextRunAt: new Date("2030-01-01T08:00:00Z"),
    });

    const result = await run({
      action: "update",
      jobId: "job-1",
      prompt: "Evening summary",
    });

    expect(result).toMatchObject({
      updated: true,
      prompt: "Evening summary",
      previous: { prompt: "Morning summary" },
    });
  });

  it("leaves alone the fields a model sends empty", async () => {
    mocks.findFirst.mockResolvedValue(job);
    mocks.update.mockResolvedValue({ ...job, expression: "0 9 * * *" });
    const input = {
      action: "update",
      jobId: "job-1",
      expression: "0 9 * * *",
      prompt: "",
      timezone: "",
    };

    // The SDK hands the tool what the schema makes of the model's input.
    await run(scheduleSchema.parse(input));

    expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
      data: {
        expression: "0 9 * * *",
        prompt: "Morning summary",
        timezone: "UTC",
      },
    });
  });

  describe("a task that happens once", () => {
    const LA = "America/Los_Angeles";
    // 3:30 PM on Dec 20 there.
    const at = new Date("2026-12-20T23:30:00.000Z");
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-15T12:00:00.000Z"));
      mocks.create.mockImplementation(
        ({ data }: { data: { expression: string } }) =>
          Promise.resolve({ id: "job-2", prompt: "Call Sam", ...data }),
      );
      mocks.update.mockImplementation(({ data }: { data: object }) =>
        Promise.resolve({ ...job, ...data }),
      );
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      ["runAt", "2026-12-20T15:30"],
      ["runAt", "2026-12-20T23:30:00Z"],
      // Some models put the date where the cron expression goes.
      ["expression", "2026-12-20T15:30:00"],
    ])("stores %s %s as its local date and time", async (field, value) => {
      const result = await run({
        action: "create",
        prompt: "Call Sam",
        timezone: LA,
        [field]: value,
      });

      expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
        data: { expression: "2026-12-20T15:30:00", nextRunAt: at },
      });
      expect(result).toMatchObject({
        created: true,
        expression: "2026-12-20T15:30:00",
      });
    });

    it.each(["2026-12-14T15:30", "2026-02-31T15:30", "2026-12-20", "tomorrow"])(
      "refuses %s",
      async (runAt) => {
        const result = await run({ action: "create", prompt: "Call Sam", runAt });

        expect(result).toHaveProperty("error");
        expect(mocks.create).not.toHaveBeenCalled();
      },
    );

    it("turns one that already ran back on when it gets a new time", async () => {
      mocks.findFirst.mockResolvedValue({
        ...job,
        expression: "2026-12-14T09:00:00",
        timezone: LA,
        enabled: false,
      });

      await run({
        action: "update",
        jobId: "job-1",
        runAt: "2026-12-20T15:30",
      });

      expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
        data: { expression: "2026-12-20T15:30:00", enabled: true, nextRunAt: at },
      });
    });

    it("won't resume one whose time has passed", async () => {
      mocks.findFirst.mockResolvedValue({
        ...job,
        expression: "2026-12-14T09:00:00",
        timezone: LA,
        enabled: false,
      });

      const result = await run({ action: "resume", jobId: "job-1" });

      expect(result).toHaveProperty("error");
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it("leaves a paused task paused when its time changes", async () => {
      mocks.findFirst.mockResolvedValue({ ...job, enabled: false });

      await run({
        action: "update",
        jobId: "job-1",
        runAt: "2026-12-20T15:30",
      });

      const { data } = mocks.update.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(data.nextRunAt).toBeNull();
      expect(data).not.toHaveProperty("enabled");
    });
  });

  it("still refuses a timezone that doesn't exist", () => {
    const parse = (timezone: string) =>
      scheduleSchema.safeParse({ action: "create", timezone }).success;
    expect(parse("Europe/Paris")).toBe(true);
    expect(parse("Mars/Base")).toBe(false);
  });
});
