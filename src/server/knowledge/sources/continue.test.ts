import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("~/server/clients/qstash", () => ({ publishSelfPost: vi.fn() }));
vi.mock("./sync-runner", () => ({ syncSource: vi.fn() }));

import { MAX_CHAIN_HOPS, shouldContinue } from "./continue";
import type { SyncOutcome } from "./sync-runner";

function outcome(over: Partial<Extract<SyncOutcome, { runId: string }>>) {
  return {
    status: "partial",
    runId: "run_1",
    fetched: 25,
    ingested: 25,
    unchanged: 0,
    deleted: 0,
    failed: 0,
    shared: 0,
    more: true,
    pages: 1,
    retryAfterMs: null,
    error: null,
    ...over,
  } as SyncOutcome;
}

describe("shouldContinue", () => {
  it("continues a run that saved pages and stopped with more to read", () => {
    expect(shouldContinue(outcome({}), 0)).toBe(true);
    // A page of skipped channels is progress too.
    expect(shouldContinue(outcome({ fetched: 0, ingested: 0 }), 3)).toBe(true);
  });

  it("stops when done, failed, skipped, stalled or out of hops", () => {
    expect(
      shouldContinue(outcome({ more: false, status: "succeeded" }), 0),
    ).toBe(false);
    expect(shouldContinue(outcome({ status: "failed" }), 0)).toBe(false);
    expect(
      shouldContinue({ status: "skipped", reason: "not_claimable" }, 0),
    ).toBe(false);
    expect(shouldContinue(outcome({ pages: 0 }), 0)).toBe(false);
    expect(shouldContinue(outcome({}), MAX_CHAIN_HOPS)).toBe(false);
  });

  it("goes on after a rate limit even when no page was saved", () => {
    expect(shouldContinue(outcome({ pages: 0, retryAfterMs: 60_000 }), 2)).toBe(
      true,
    );
  });
});
