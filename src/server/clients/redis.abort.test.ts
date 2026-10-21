import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: { REDIS_URL: "redis://test" as string | undefined },
}));
vi.mock("~/env", () => mockEnv);

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("ioredis", () => ({
  default: class {
    on() {
      return this;
    }
    async get(key: string) {
      return store.get(key) ?? null;
    }
    async set(key: string, value: string) {
      store.set(key, value);
      return "OK";
    }
    async del(key: string) {
      return store.delete(key) ? 1 : 0;
    }
  },
}));

import {
  clearRunAbortRequest,
  isRunAbortRequested,
  requestRunAbort,
} from "./redis";

const runA = new Date("2026-10-20T12:00:00.000Z");
const runB = new Date("2026-10-20T12:00:05.000Z");

beforeEach(() => {
  store.clear();
});

describe("run abort flag", () => {
  it("stops the run it was requested for", async () => {
    await requestRunAbort("conv_1", runA);
    expect(await isRunAbortRequested("conv_1", runA)).toBe(true);
  });

  it("never stops the conversation's next run", async () => {
    // A stop that landed after run A had already finished leaves the flag
    // behind; run B claims the conversation and must not see it.
    await requestRunAbort("conv_1", runA);
    expect(await isRunAbortRequested("conv_1", runB)).toBe(false);
  });

  it("reaches the segment that took over a stopped claim", async () => {
    // A stop that read segment A's claim just before A handed off to B must
    // still land on B, which watches both claims.
    await requestRunAbort("conv_1", runA);
    expect(await isRunAbortRequested("conv_1", [runB, runA])).toBe(true);
    expect(
      await isRunAbortRequested("conv_1", [runB, new Date("2026-10-20T11:59:00.000Z")]),
    ).toBe(false);
  });

  it("is scoped to its conversation and clears", async () => {
    await requestRunAbort("conv_1", runA);
    expect(await isRunAbortRequested("conv_2", runA)).toBe(false);
    await clearRunAbortRequest("conv_1");
    expect(await isRunAbortRequested("conv_1", runA)).toBe(false);
  });
});
