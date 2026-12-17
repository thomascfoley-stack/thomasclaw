import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  findJob: vi.fn(),
  runSingleCronJob: vi.fn(),
  env: { CRON_SECRET: "cron-secret" as string | undefined, NODE_ENV: "test" },
}));

vi.mock("next/server", async (load) => ({
  ...(await load<Record<string, unknown>>()),
  after: mocks.after,
}));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: { cronJob: { findUnique: mocks.findJob } },
}));
vi.mock("~/server/cron/run-single-job", () => ({
  runSingleCronJob: mocks.runSingleCronJob,
}));
vi.mock("~/server/clients/job-queue", () => ({
  enqueueCronJob: vi.fn(),
  isWorkerQueueEnabled: () => false,
}));

import { POST } from "./route";

function executeRequest(body: Record<string, unknown>): Request {
  return new Request("http://localhost/api/cron/trustclaw/execute", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer cron-secret",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findJob.mockResolvedValue({ lockedBy: "inv_1" });
});

describe("POST /api/cron/trustclaw/execute", () => {
  it.each([
    [{ calls: 3 }, 3],
    // A caller from before the count: the first of a chain.
    [{}, 1],
  ])("passes on how many calls led to it (%j)", async (extra, calls) => {
    const res = await POST(
      executeRequest({ jobId: "job_1", invocationId: "inv_1", ...extra }),
    );

    expect(res.status).toBe(202);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.runSingleCronJob).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: "job_1", calls }),
    );
  });
});
