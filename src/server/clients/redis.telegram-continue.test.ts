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
    async set(key: string, value: string, ...args: Array<string | number>) {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    }
    async exists(key: string) {
      return store.has(key) ? 1 : 0;
    }
  },
}));

import {
  claimTelegramContinuation,
  isTelegramContinuationClaimed,
} from "./redis";

beforeEach(() => {
  store.clear();
});

describe("telegram continuation claims", () => {
  it("lets only the first handoff start a segment", async () => {
    expect(await claimTelegramContinuation(41, 2)).toBe(true);
    expect(await claimTelegramContinuation(41, 2)).toBe(false);
  });

  it("keeps segments and updates apart", async () => {
    await claimTelegramContinuation(41, 2);

    expect(await claimTelegramContinuation(41, 3)).toBe(true);
    expect(await claimTelegramContinuation(42, 2)).toBe(true);
  });

  it("reports whether a segment was claimed", async () => {
    expect(await isTelegramContinuationClaimed(41, 2)).toBe(false);

    await claimTelegramContinuation(41, 2);

    expect(await isTelegramContinuationClaimed(41, 2)).toBe(true);
  });
});
