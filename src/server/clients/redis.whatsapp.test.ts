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
    async get(key: string) {
      return store.get(key) ?? null;
    }
    async exists(key: string) {
      return store.has(key) ? 1 : 0;
    }
  },
}));

import {
  claimWhatsAppContinuation,
  getWhatsAppActive,
  isWhatsAppContinuationClaimed,
  setWhatsAppActive,
} from "./redis";

beforeEach(() => {
  store.clear();
});

describe("whatsapp active run", () => {
  it("tracks the newest message per instance", async () => {
    expect(await getWhatsAppActive("inst_1")).toBeNull();
    await setWhatsAppActive("inst_1", "wamid.A");
    await setWhatsAppActive("inst_1", "wamid.B");
    await setWhatsAppActive("inst_2", "wamid.C");

    expect(await getWhatsAppActive("inst_1")).toBe("wamid.B");
    expect(await getWhatsAppActive("inst_2")).toBe("wamid.C");
  });
});

describe("whatsapp continuation claims", () => {
  it("lets only the first handoff start a segment", async () => {
    expect(await claimWhatsAppContinuation("wamid.A", 2)).toBe(true);
    expect(await claimWhatsAppContinuation("wamid.A", 2)).toBe(false);
    expect(await claimWhatsAppContinuation("wamid.A", 3)).toBe(true);
    expect(await claimWhatsAppContinuation("wamid.B", 2)).toBe(true);
  });

  it("reports whether a segment was claimed", async () => {
    expect(await isWhatsAppContinuationClaimed("wamid.A", 2)).toBe(false);
    await claimWhatsAppContinuation("wamid.A", 2);
    expect(await isWhatsAppContinuationClaimed("wamid.A", 2)).toBe(true);
  });
});
