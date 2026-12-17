import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: { CRON_SECRET: "cron-secret" as string | undefined },
  findRun: vi.fn(),
  handOffCronLock: vi.fn(),
  continueCronJob: vi.fn(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: { cronRun: { findFirst: mocks.findRun } },
}));
vi.mock("~/server/cron/run-single-job", () => ({
  handOffCronLock: mocks.handOffCronLock,
  continueCronJob: mocks.continueCronJob,
}));

import { POST } from "./route";

const lockedAt = "2026-10-21T19:00:00.000Z";
const validBody = {
  jobId: "job_1",
  invocationId: "inv_1",
  runId: "run_1",
  conversationId: "conv_sched",
  lockedAt,
  now: "2026-10-21T18:59:00.000Z",
  segment: 2,
};

function continueRequest(
  body: Record<string, unknown> = validBody,
  authorization = "Bearer cron-secret",
): Request {
  return new Request("http://localhost/api/cron/trustclaw/continue", {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.CRON_SECRET = "cron-secret";
  mocks.findRun.mockResolvedValue({ id: "run_1" });
});

describe("POST /api/cron/trustclaw/continue", () => {
  it("rejects callers without the server secret", async () => {
    const res = await POST(continueRequest(undefined, "Bearer nope"));

    expect(res.status).toBe(401);
    expect(mocks.handOffCronLock).not.toHaveBeenCalled();
  });

  it("fails closed when CRON_SECRET isn't set", async () => {
    mocks.env.CRON_SECRET = undefined;

    const res = await POST(continueRequest(undefined, "Bearer undefined"));

    expect(res.status).toBe(503);
    expect(mocks.handOffCronLock).not.toHaveBeenCalled();
  });

  it("rejects segment numbers past the chain cap", async () => {
    const res = await POST(continueRequest({ ...validBody, segment: 999 }));

    expect(res.status).toBe(400);
  });

  it("refuses a run that is no longer open", async () => {
    mocks.findRun.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(404);
    expect(mocks.findRun).toHaveBeenCalledWith({
      where: { id: "run_1", jobId: "job_1", status: "running" },
      select: { id: true },
    });
    expect(mocks.handOffCronLock).not.toHaveBeenCalled();
  });

  it("refuses when the previous segment no longer holds the lock", async () => {
    mocks.handOffCronLock.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(409);
    expect(mocks.handOffCronLock).toHaveBeenCalledWith(
      "job_1",
      "inv_1",
      new Date(lockedAt),
    );
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("takes over the lock and runs the segment in the background", async () => {
    const restamped = new Date("2026-10-21T19:04:00.000Z");
    mocks.handOffCronLock.mockResolvedValue(restamped);

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    const task = mocks.after.mock.calls[0]![0] as () => Promise<void>;
    await task();
    expect(mocks.continueCronJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job_1",
        invocationId: "inv_1",
        runId: "run_1",
        lockedAt: restamped,
        segment: 2,
        conversationId: "conv_sched",
        now: new Date("2026-10-21T18:59:00.000Z"),
      }),
    );
  });

  it("passes on how many calls led to it", async () => {
    mocks.handOffCronLock.mockResolvedValue(new Date());

    await POST(continueRequest({ ...validBody, calls: 3 }));
    const task = mocks.after.mock.calls[0]![0] as () => Promise<void>;
    await task();

    expect(mocks.continueCronJob).toHaveBeenCalledWith(
      expect.objectContaining({ calls: 3 }),
    );
  });
});
