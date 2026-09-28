import { beforeEach, describe, expect, it, vi } from "vitest";

type Hit = { content: string; sourceId?: string; bucket?: string; relevance?: number };
type QueryArgs = {
  query: string;
  type?: string;
  collection?: string;
  maxResults?: number;
  mode?: string;
  additionalMetadataFilter?: Record<string, string>;
};
type MemoryWrite = { id: string; text: string; bucket: string };

const hydra = vi.hoisted(() => {
  class HydraError extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
    }
  }
  return {
    HydraError,
    configured: true,
    ingest: vi.fn(),
    query: vi.fn<(args: QueryArgs) => Promise<{ hits: Hit[] }>>(),
    saveOne: vi.fn<(args: { collection: string } & MemoryWrite) => Promise<string>>(),
    saveMany: vi.fn<
      (args: { collection: string; items: MemoryWrite[] }) => Promise<{
        ids: string[];
        errors: string[];
      }>
    >(),
    deleteMemories: vi.fn<(args: { collection: string; ids: string[] }) => Promise<number>>(),
    db: {
      memoryBucket: { findMany: vi.fn() },
      composioClawInstance: { findUnique: vi.fn(), update: vi.fn() },
      memory: { findMany: vi.fn() },
    },
  };
});

vi.mock("~/server/clients/hydradb", () => ({
  HydraError: hydra.HydraError,
  HYDRA_MAX_MEMORY_BATCH: 2,
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestMemories: hydra.ingest,
  hydraQuery: hydra.query,
  hydraSaveMemory: hydra.saveOne,
  hydraSaveMemories: hydra.saveMany,
  hydraDeleteMemories: hydra.deleteMemories,
}));
vi.mock("~/server/clients/db", () => ({ db: hydra.db }));
vi.mock("../../bucket-service", () => ({ ensureBucketsSeeded: vi.fn() }));

import {
  effectiveBucket,
  mergeRecall,
  migrateLegacyMemories,
  rememberInHydra,
  removeMemory,
  searchMemories,
  storeMemory,
} from "./hydra-memory";

beforeEach(() => {
  vi.clearAllMocks();
  hydra.configured = true;
  hydra.db.memoryBucket.findMany.mockResolvedValue([
    { slug: "general" },
    { slug: "sales" },
    { slug: "product" },
  ]);
  // Already migrated unless a test says otherwise.
  hydra.db.composioClawInstance.findUnique.mockResolvedValue({
    hydraMemoryMigratedAt: new Date(),
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("effectiveBucket", () => {
  const known = new Set(["general", "sales"]);
  it("keeps a live bucket", () => {
    expect(effectiveBucket("sales", known)).toBe("sales");
  });
  it("treats untagged and deleted-bucket memories as General", () => {
    expect(effectiveBucket(undefined, known)).toBe("general");
    expect(effectiveBucket("gone", known)).toBe("general");
  });
});

describe("storeMemory", () => {
  it("writes to the instance's collection with its bucket", async () => {
    hydra.saveOne.mockResolvedValueOnce("mem_x");
    await expect(storeMemory("i1", "  Likes green  ", "sales")).resolves.toBe("mem_x");
    const args = hydra.saveOne.mock.calls[0]![0];
    expect(args).toMatchObject({ collection: "col_i1", text: "Likes green", bucket: "sales" });
    expect(args.id).toMatch(/^mem_[0-9a-f-]{36}$/);
  });

  it("fails loudly without HydraDB (there is no fallback store)", async () => {
    hydra.configured = false;
    await expect(storeMemory("i1", "x", "general")).rejects.toThrow("needs HydraDB");
    expect(hydra.saveOne).not.toHaveBeenCalled();
  });

  it("refuses an empty memory", async () => {
    await expect(storeMemory("i1", "   ", "general")).rejects.toThrow("empty");
  });

  it("propagates a HydraDB failure so the caller can report it", async () => {
    hydra.saveOne.mockRejectedValueOnce(new Error("hydra down"));
    await expect(storeMemory("i1", "x", "general")).rejects.toThrow("hydra down");
  });
});

describe("searchMemories", () => {
  it("lets HydraDB filter a single named bucket exactly", async () => {
    hydra.query.mockResolvedValueOnce({
      hits: [{ content: "Deal closes Friday", bucket: "sales", sourceId: "m1" }],
    });
    const results = await searchMemories({
      instanceId: "i1",
      query: "deal",
      buckets: ["sales"],
      limit: 5,
    });
    expect(hydra.query.mock.calls[0]![0]).toMatchObject({
      type: "memory",
      collection: "col_i1",
      maxResults: 5,
      additionalMetadataFilter: { bucket: "sales" },
    });
    expect(results).toEqual([
      { id: "m1", content: "Deal closes Friday", bucket: "sales", relevance: undefined },
    ]);
  });

  it("filters General locally so untagged memories and summaries still count", async () => {
    hydra.query.mockResolvedValueOnce({
      hits: [
        { content: "untagged summary" },
        { content: "sales fact", bucket: "sales" },
        { content: "orphaned", bucket: "deleted-bucket" },
        { content: "general fact", bucket: "general" },
      ],
    });
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["general"],
      limit: 5,
    });
    const args = hydra.query.mock.calls[0]![0];
    expect(args.additionalMetadataFilter).toBeUndefined();
    expect(args.maxResults).toBe(15);
    expect(results.map((r) => r.content)).toEqual([
      "untagged summary",
      "orphaned",
      "general fact",
    ]);
  });

  it("scopes active + General and de-duplicates, capped at the limit", async () => {
    hydra.query.mockResolvedValueOnce({
      hits: [
        { content: "A", bucket: "sales" },
        { content: " a ", bucket: "general" },
        { content: "B", bucket: "product" },
        { content: "C", bucket: "general" },
        { content: "D", bucket: "sales" },
      ],
    });
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["sales", "general"],
      limit: 2,
    });
    expect(results.map((r) => r.content)).toEqual(["A", "C"]);
  });

  it("falls back to local filtering when HydraDB refuses the filter", async () => {
    hydra.query
      .mockRejectedValueOnce(new hydra.HydraError("bad filter", 400))
      .mockResolvedValueOnce({ hits: [{ content: "x", bucket: "sales" }] });
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["sales"],
      limit: 5,
    });
    expect(hydra.query).toHaveBeenCalledTimes(2);
    expect(hydra.query.mock.calls[1]![0].additionalMetadataFilter).toBeUndefined();
    expect(results).toHaveLength(1);
  });

  it("throws other HydraDB failures", async () => {
    hydra.query.mockRejectedValueOnce(new hydra.HydraError("down", 503));
    await expect(
      searchMemories({ instanceId: "i1", query: "q", buckets: ["sales"], limit: 5 }),
    ).rejects.toThrow("down");
  });
});

describe("removeMemory", () => {
  it("deletes from the instance's collection", async () => {
    hydra.deleteMemories.mockResolvedValueOnce(1);
    await removeMemory("i1", "mem_1");
    expect(hydra.deleteMemories).toHaveBeenCalledWith({ collection: "col_i1", ids: ["mem_1"] });
  });

  it("treats already-deleted as done", async () => {
    hydra.deleteMemories.mockRejectedValueOnce(new hydra.HydraError("nope", 404));
    await expect(removeMemory("i1", "mem_1")).resolves.toBeUndefined();
  });
});

describe("rememberInHydra", () => {
  it("tags compaction summaries as General and never throws", async () => {
    hydra.ingest.mockResolvedValueOnce({ saved: 1, ids: ["a"], errors: [] });
    await expect(rememberInHydra("i1", ["summary"], { infer: true })).resolves.toBe(1);
    expect(hydra.ingest).toHaveBeenCalledWith({
      texts: ["summary"],
      collection: "col_i1",
      infer: true,
      additionalMetadata: { bucket: "general" },
    });

    hydra.ingest.mockRejectedValueOnce(new Error("down"));
    await expect(rememberInHydra("i1", ["summary"])).resolves.toBe(0);
  });

  it("is a no-op when HydraDB is not configured", async () => {
    hydra.configured = false;
    await expect(rememberInHydra("i1", ["x"])).resolves.toBe(0);
    expect(hydra.ingest).not.toHaveBeenCalled();
  });
});

describe("migrateLegacyMemories", () => {
  it("does nothing once the instance is migrated", async () => {
    await migrateLegacyMemories("i1");
    expect(hydra.db.memory.findMany).not.toHaveBeenCalled();
  });

  it("copies every Neon memory in batches with stable ids, then marks it done", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
    });
    hydra.db.memory.findMany
      .mockResolvedValueOnce([
        { id: "a", content: "one", category: "sales" },
        { id: "b", content: "two", category: "general" },
      ])
      .mockResolvedValueOnce([{ id: "c", content: "three", category: "product" }]);
    hydra.saveMany.mockResolvedValue({ ids: ["x"], errors: [] });

    await migrateLegacyMemories("i1");

    expect(hydra.saveMany.mock.calls.map((c) => c[0].items)).toEqual([
      [
        { id: "mem_a", text: "one", bucket: "sales" },
        { id: "mem_b", text: "two", bucket: "general" },
      ],
      [{ id: "mem_c", text: "three", bucket: "product" }],
    ]);
    // Cursor paging so a large store is copied in full, not just the first page.
    expect(hydra.db.memory.findMany.mock.calls[1]![0]).toMatchObject({
      cursor: { id: "b" },
      skip: 1,
    });
    const update = hydra.db.composioClawInstance.update.mock.calls[0]![0] as {
      where: { id: string };
      data: { hydraMemoryMigratedAt: Date };
    };
    expect(update.where).toEqual({ id: "i1" });
    expect(update.data.hydraMemoryMigratedAt).toBeInstanceOf(Date);
  });

  it("leaves the flag unset when HydraDB rejects part of the copy, so it retries", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
    });
    hydra.db.memory.findMany.mockResolvedValueOnce([
      { id: "a", content: "one", category: "sales" },
    ]);
    hydra.saveMany.mockResolvedValueOnce({ ids: [], errors: ["quota"] });

    await expect(migrateLegacyMemories("i1")).rejects.toThrow("quota");
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });
});

describe("mergeRecall", () => {
  it("keeps primary order, drops near-duplicates, and caps the total", () => {
    expect(mergeRecall(["A", "b"], [" a ", "C", "D"], 3)).toEqual(["A", "b", "C"]);
  });

  it("ignores blank entries", () => {
    expect(mergeRecall(["", "  "], ["x"], 5)).toEqual(["x"]);
  });
});
