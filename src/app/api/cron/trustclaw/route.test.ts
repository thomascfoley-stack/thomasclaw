import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: {
    NODE_ENV: "production",
    CRON_SECRET: "cron-secret",
    NEXT_PUBLIC_APP_URL: "https://thomasclaw.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "thomasclaw-liard.vercel.app" as
      | string
      | undefined,
  },
  queryRaw: vi.fn(),
  runUpdateMany: vi.fn(),
  jobUpdateMany: vi.fn(),
  jobFindUnique: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("next/server", () => ({
  after: mocks.after,
  NextResponse: {
    json: (body: object, init?: ResponseInit) => Response.json(body, init),
  },
}));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    cronRun: { updateMany: mocks.runUpdateMany },
    cronJob: {
      updateMany: mocks.jobUpdateMany,
      findUnique: mocks.jobFindUnique,
    },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/tools/cron-utils", () => ({
  computeNextRunSafe: () => new Date("2026-10-22T09:00:00.000Z"),
}));
vi.mock("~/server/clients/qstash", () => ({
  isQstashEnabled: () => false,
  scheduleNextFire: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/knowledge-service", () => ({
  syncDueUrlSources: vi.fn(),
}));
vi.mock("~/server/clients/job-queue", () => ({
  isWorkerQueueEnabled: () => false,
}));
vi.mock("~/server/knowledge/sources/sync-due", () => ({
  syncDueAssistantSources: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/turn-backfill", () => ({
  backfillDueTurns: vi.fn(),
}));

import { GET } from "./route";

const claimedJob = {
  id: "job_1",
  instanceId: "inst_1",
  expression: "0 9 * * *",
  timezone: "UTC",
};

function sweepRequest(): Request {
  return new Request("http://localhost/api/cron/trustclaw", {
    headers: { authorization: "Bearer cron-secret" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.env.VERCEL_PROJECT_PRODUCTION_URL = "thomasclaw-liard.vercel.app";
  // First the claim (one due job), then the disabled-job scan (none).
  mocks.queryRaw.mockResolvedValueOnce([claimedJob]).mockResolvedValueOnce([]);
  mocks.runUpdateMany.mockResolvedValue({ count: 0 });
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.jobFindUnique.mockResolvedValue(claimedJob);
  mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
});

describe("GET /api/cron/trustclaw dispatch", () => {
  it("dispatches to this project's Vercel production domain", async () => {
    const res = await GET(sweepRequest());

    expect(res.status).toBe(200);
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://thomasclaw-liard.vercel.app/api/cron/trustclaw/execute",
    );
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer cron-secret",
    );
    expect(JSON.parse(init.body as string)).toMatchObject({ jobId: "job_1" });
  });

  it("falls back to the app URL when self-hosted", async () => {
    mocks.env.VERCEL_PROJECT_PRODUCTION_URL = undefined;

    await GET(sweepRequest());

    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://thomasclaw.vercel.app/api/cron/trustclaw/execute",
    );
  });

  it("releases the claim when the dispatch is refused", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 404 }));

    const res = await GET(sweepRequest());

    expect(await res.json()).toMatchObject({
      results: [{ jobId: "job_1", status: "dispatch_failed" }],
    });
    // [0] re-stamps the lock before the dispatch, [1] releases it.
    expect(mocks.jobUpdateMany.mock.calls[1]![0]).toMatchObject({
      where: { id: "job_1" },
      data: { lockedAt: null, lockedBy: null },
    });
  });

  it("starts only the first job of an account and queues the rest", async () => {
    mocks.queryRaw.mockReset();
    mocks.queryRaw
      .mockResolvedValueOnce([
        {
          ...claimedJob,
          id: "job_late",
          scheduledFor: new Date("2026-10-22T15:00:00.000Z"),
        },
        {
          ...claimedJob,
          id: "job_early",
          scheduledFor: new Date("2026-10-22T13:00:00.000Z"),
        },
        { ...claimedJob, id: "job_other", instanceId: "inst_2" },
      ])
      .mockResolvedValueOnce([]);

    await GET(sweepRequest());

    const bodies = mocks.fetch.mock.calls.map(
      ([, init]) =>
        JSON.parse((init as RequestInit).body as string) as {
          jobId: string;
          queue: Array<{ jobId: string }>;
        },
    );
    expect(bodies).toHaveLength(2);
    expect(bodies).toContainEqual(
      expect.objectContaining({
        jobId: "job_early",
        scheduledFor: "2026-10-22T13:00:00.000Z",
        queue: [
          { jobId: "job_late", scheduledFor: "2026-10-22T15:00:00.000Z" },
        ],
      }),
    );
    expect(bodies).toContainEqual(
      expect.objectContaining({ jobId: "job_other", queue: [] }),
    );
  });
});
