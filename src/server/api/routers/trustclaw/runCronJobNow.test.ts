import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {
    CRON_SECRET: "cron-secret",
    NEXT_PUBLIC_APP_URL: "https://thomasclaw.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "thomasclaw-liard.vercel.app" as
      | string
      | undefined,
  },
  instanceFindUnique: vi.fn(),
  jobFindFirst: vi.fn(),
  jobUpdateMany: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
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
import { runCronJobNow } from "./runCronJobNow";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const createCaller = createCallerFactory(router({ runCronJobNow }));
const caller = createCaller({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.env.VERCEL_PROJECT_PRODUCTION_URL = "thomasclaw-liard.vercel.app";
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.jobFindFirst.mockResolvedValue({ id: "job_1" });
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
});

describe("runCronJobNow", () => {
  it("dispatches to this project's Vercel production domain", async () => {
    expect(await caller.runCronJobNow({ jobId: "job_1" })).toEqual({
      started: true,
    });

    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://thomasclaw-liard.vercel.app/api/cron/trustclaw/execute",
    );
    expect(JSON.parse(init.body as string)).toMatchObject({
      jobId: "job_1",
      trigger: "manual",
    });
  });

  it("falls back to the app URL when self-hosted", async () => {
    mocks.env.VERCEL_PROJECT_PRODUCTION_URL = undefined;

    await caller.runCronJobNow({ jobId: "job_1" });

    expect(mocks.fetch.mock.calls[0]![0]).toBe(
      "https://thomasclaw.vercel.app/api/cron/trustclaw/execute",
    );
  });

  it("releases the lock and errors when the dispatch is refused", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 404 }));

    await expect(caller.runCronJobNow({ jobId: "job_1" })).rejects.toThrow(
      "Could not start the run",
    );
    const release = mocks.jobUpdateMany.mock.calls[1]![0] as {
      where: { id: string };
      data: object;
    };
    expect(release.where.id).toBe("job_1");
    expect(release.data).toEqual({ lockedAt: null, lockedBy: null });
  });
});
