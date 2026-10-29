import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  passFindUnique: vi.fn(),
  passUpdate: vi.fn(),
  feedUpsert: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    officeAgentPass: { findUnique: mocks.passFindUnique, update: mocks.passUpdate },
    officeFeed: { upsert: mocks.feedUpsert, update: vi.fn() },
    composioClawInstance: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}));
vi.mock("~/env", () => ({
  env: { HYDRADB_API_KEY: undefined, HYDRADB_DATABASE: undefined, HYDRADB_COLLECTION: undefined },
}));

import { ingestMemoryPush } from "./memory-ingest";
import { MAX_MEMORY_ITEMS } from "./memory-payload";

const token = "office_test-token";
const pass = {
  id: "pass1",
  userId: "user1",
  name: "Grok Bot",
  scopes: ["report"],
  revokedAt: null,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
  lastUsedAt: null,
};
const now = new Date("2026-10-29T17:00:00Z");
const body = (items: object[]) => JSON.stringify({ items });

describe("ingestMemoryPush", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    mocks.passFindUnique.mockResolvedValue(pass);
    mocks.feedUpsert.mockResolvedValue({});
    mocks.passUpdate.mockResolvedValue({});
  });

  it("refuses a missing, revoked or unknown pass without writing", async () => {
    expect(await ingestMemoryPush({ token: null, body: "{}" })).toMatchObject({ ok: false, status: 401 });
    mocks.passFindUnique.mockResolvedValue(null);
    expect(await ingestMemoryPush({ token, body: body([{ bot: "Gus", text: "x" }]) })).toMatchObject({ ok: false, status: 401 });
    mocks.passFindUnique.mockResolvedValue({ ...pass, revokedAt: new Date() });
    expect(await ingestMemoryPush({ token, body: body([{ bot: "Gus", text: "x" }]) })).toMatchObject({ ok: false, status: 401 });
    expect(mocks.feedUpsert).not.toHaveBeenCalled();
    expect(mocks.passUpdate).not.toHaveBeenCalled();
  });

  it("takes a burst: no minimum interval, even right after a status push", async () => {
    mocks.passFindUnique.mockResolvedValue({
      ...pass,
      lastUsedAt: new Date(now.getTime() - 500),
    });
    const result = await ingestMemoryPush({
      token,
      body: body([{ bot: "Gus", text: "hello" }]),
      now,
    });
    expect(result).toMatchObject({ ok: true, userId: "user1", feedName: "Grok Bot" });
  });

  it("renews the pass without stamping lastUsedAt, so the status push isn't delayed", async () => {
    await ingestMemoryPush({ token, body: body([{ bot: "Gus", text: "hi" }]), now });
    const data = (mocks.passUpdate.mock.calls[0]?.[0] as { data: Record<string, object> }).data;
    expect(data).not.toHaveProperty("lastUsedAt");
    expect(data.useCount).toEqual({ increment: 1 });
    expect(data.expiresAt).toBeInstanceOf(Date);
  });

  it("creates the owner's feed row when memory comes before the first status push", async () => {
    await ingestMemoryPush({ token, body: body([{ bot: "Gus", text: "hi" }]), now });
    expect(mocks.feedUpsert).toHaveBeenCalledWith({
      where: { userId: "user1" },
      create: { userId: "user1", name: "Grok Bot" },
      update: {},
    });
  });

  it("reports what it kept and dropped", async () => {
    const result = await ingestMemoryPush({
      token,
      body: body([{ bot: "Gus", text: "keep" }, { text: "no bot" }]),
      now,
    });
    if (!result.ok) throw new Error("expected ok");
    expect(result.items).toHaveLength(1);
    expect(result.dropped).toBe(1);
  });

  it("refuses bad JSON, a wrong shape, too many items and nothing usable", async () => {
    expect(await ingestMemoryPush({ token, body: "{nope", now })).toMatchObject({ ok: false, status: 400 });
    expect(await ingestMemoryPush({ token, body: '{"bots":[]}', now })).toMatchObject({ ok: false, status: 422 });
    const many = Array.from({ length: MAX_MEMORY_ITEMS + 1 }, (_, i) => ({ bot: "Gus", text: `m${i}` }));
    expect(await ingestMemoryPush({ token, body: body(many), now })).toMatchObject({ ok: false, status: 422 });
    expect(await ingestMemoryPush({ token, body: body([{ bot: "Gus" }]), now })).toMatchObject({ ok: false, status: 422 });
    expect(mocks.feedUpsert).not.toHaveBeenCalled();
  });
});
