// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

interface Job {
  lockedAt: Date | null;
  lastRunAt: Date | null;
}
interface Options {
  enabled: boolean;
  refetchInterval: (query: {
    state: { data: { items: Job[] } | undefined };
  }) => number | false;
}
const mocks = vi.hoisted(() => ({
  job: { current: undefined as Job | undefined },
  options: { current: undefined as Options | undefined },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getCronJobs: {
        useQuery: (_input: object, options: Options) => {
          mocks.options.current = options;
          return {
            data: mocks.job.current && { items: [mocks.job.current] },
          };
        },
      },
    },
  },
}));

import { useJobRun } from "./use-job-run";

const monday = new Date("2026-12-14T16:30:00Z");
const interval = (job?: Job) =>
  mocks.options.current?.refetchInterval({
    state: { data: job && { items: [job] } },
  });

afterEach(() => {
  cleanup();
  mocks.job.current = undefined;
});

describe("useJobRun", () => {
  it("says when a run starts and calls once when it ends", () => {
    const onEnd = vi.fn();
    const { result, rerender } = renderHook(() => useJobRun("job_1", onEnd));
    expect(result.current).toBe(false);

    mocks.job.current = { lockedAt: null, lastRunAt: monday };
    rerender();
    mocks.job.current = { lockedAt: new Date(), lastRunAt: monday };
    rerender();
    expect(result.current).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();

    mocks.job.current = { lockedAt: null, lastRunAt: new Date() };
    rerender();
    rerender();
    expect(result.current).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("polls only while the job runs, and not for a run that died", () => {
    renderHook(() => useJobRun("job_1", vi.fn()));
    expect(interval()).toBe(false);
    expect(interval({ lockedAt: null, lastRunAt: monday })).toBe(false);
    expect(interval({ lockedAt: new Date(), lastRunAt: monday })).toBe(4000);
    expect(interval({ lockedAt: monday, lastRunAt: monday })).toBe(false);
  });
});
