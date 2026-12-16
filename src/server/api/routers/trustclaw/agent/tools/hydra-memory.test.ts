import { beforeEach, describe, expect, it, vi } from "vitest";

type Hit = {
  content: string;
  sourceId?: string;
  bucket?: string;
  relevance?: number;
};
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
    saveOne:
      vi.fn<(args: { collection: string } & MemoryWrite) => Promise<string>>(),
    saveMany: vi.fn<
      (args: { collection: string; items: MemoryWrite[] }) => Promise<{
        ids: string[];
        errors: string[];
        unacknowledged: number;
      }>
    >(),
    deleteMemories:
      vi.fn<(args: { collection: string; ids: string[] }) => Promise<number>>(),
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
    await expect(storeMemory("i1", "  Likes green  ", "sales")).resolves.toBe(
      "mem_x",
    );
    const args = hydra.saveOne.mock.calls[0]![0];
    expect(args).toMatchObject({
      collection: "col_i1",
      text: "Likes green",
      bucket: "sales",
    });
    expect(args.id).toMatch(/^mem_[0-9a-f-]{36}$/);
  });

  it("never waits on (or fails because of) the legacy migration", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValue({
      hydraMemoryMigratedAt: null,
    });
    hydra.saveOne.mockResolvedValueOnce("mem_x");
    await storeMemory("i1", "x", "general");
    expect(hydra.db.memory.findMany).not.toHaveBeenCalled();
  });

  it("fails loudly without HydraDB (there is no fallback store)", async () => {
    hydra.configured = false;
    await expect(storeMemory("i1", "x", "general")).rejects.toThrow(
      "Memory isn't set up on this server yet.",
    );
    expect(hydra.saveOne).not.toHaveBeenCalled();
  });

  it("refuses an empty memory", async () => {
    await expect(storeMemory("i1", "   ", "general")).rejects.toThrow("empty");
  });

  it("propagates a HydraDB failure so the caller can report it", async () => {
    hydra.saveOne.mockRejectedValueOnce(new Error("hydra down"));
    await expect(storeMemory("i1", "x", "general")).rejects.toThrow(
      "hydra down",
    );
  });
});

describe("searchMemories", () => {
  it("lets HydraDB filter a single named bucket exactly", async () => {
    hydra.query.mockResolvedValueOnce({
      hits: [
        { content: "Deal closes Friday", bucket: "sales", sourceId: "m1" },
      ],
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
      {
        id: "m1",
        content: "Deal closes Friday",
        bucket: "sales",
        relevance: undefined,
      },
    ]);
  });

  // Route each query by its filter, like HydraDB would.
  function serve(byBucket: Record<string, Hit[]>, sweep: Hit[]) {
    hydra.query.mockImplementation((args) => {
      const bucket = args.additionalMetadataFilter?.bucket;
      const hits: Hit[] =
        bucket === undefined ? sweep : (byBucket[bucket] ?? []);
      return Promise.resolve({ hits });
    });
  }

  it("General = exact General plus untagged and orphaned items from a sweep", async () => {
    serve(
      {
        general: [
          { content: "general fact", bucket: "general", relevance: 0.9 },
        ],
      },
      [
        { content: "untagged summary", relevance: 0.8 },
        { content: "sales fact", bucket: "sales", relevance: 0.95 },
        { content: "orphaned", bucket: "deleted-bucket", relevance: 0.7 },
      ],
    );
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["general"],
      limit: 5,
    });
    const filters = hydra.query.mock.calls.map(
      (c) => c[0].additionalMetadataFilter?.bucket,
    );
    expect(filters.sort()).toEqual(["general", undefined]);
    expect(results.map((r) => r.content)).toEqual([
      "general fact",
      "untagged summary",
      "orphaned",
    ]);
  });

  it("queries each bucket exactly, so a busy bucket can't crowd out a quiet one", async () => {
    const busy = Array.from({ length: 15 }, (_, i) => ({
      content: `product ${i}`,
      bucket: "product",
      relevance: 0.99,
    }));
    serve(
      {
        sales: [
          { content: "the one sales fact", bucket: "sales", relevance: 0.4 },
        ],
        general: [],
      },
      busy,
    );
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["sales", "general"],
      limit: 5,
    });
    expect(results.map((r) => r.content)).toEqual(["the one sales fact"]);
  });

  it("merges by relevance, de-duplicates, and caps at the limit", async () => {
    serve(
      {
        sales: [
          { content: "A", bucket: "sales", relevance: 0.9 },
          { content: "D", bucket: "sales", relevance: 0.2 },
        ],
        general: [
          { content: " a ", bucket: "general", relevance: 0.8 },
          { content: "C", bucket: "general", relevance: 0.7 },
        ],
      },
      [],
    );
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["sales", "general"],
      limit: 2,
    });
    expect(results.map((r) => r.content)).toEqual(["A", "C"]);
  });

  it("drops weak hits relative to the best one when asked", async () => {
    serve(
      {
        general: [
          { content: "strong", bucket: "general", relevance: 0.8 },
          { content: "weak", bucket: "general", relevance: 0.2 },
        ],
      },
      [],
    );
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["general"],
      limit: 5,
      relativeFloor: 0.5,
    });
    expect(results.map((r) => r.content)).toEqual(["strong"]);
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
    expect(
      hydra.query.mock.calls[1]![0].additionalMetadataFilter,
    ).toBeUndefined();
    expect(results).toHaveLength(1);
  });

  it("keeps the buckets that answered when one bucket's query fails", async () => {
    hydra.query.mockImplementation((args) =>
      args.additionalMetadataFilter?.bucket === "sales"
        ? Promise.reject(new hydra.HydraError("down", 503))
        : Promise.resolve({
            hits: [{ content: "general fact", bucket: "general" }],
          }),
    );
    const results = await searchMemories({
      instanceId: "i1",
      query: "q",
      buckets: ["sales", "general"],
      limit: 5,
    });
    expect(results.map((r) => r.content)).toEqual(["general fact"]);
  });

  it("throws other HydraDB failures", async () => {
    hydra.query.mockRejectedValueOnce(new hydra.HydraError("down", 503));
    await expect(
      searchMemories({
        instanceId: "i1",
        query: "q",
        buckets: ["sales"],
        limit: 5,
      }),
    ).rejects.toThrow("down");
  });
});

describe("removeMemory", () => {
  it("deletes from the instance's collection", async () => {
    hydra.deleteMemories.mockResolvedValueOnce(1);
    await removeMemory("i1", "mem_1");
    expect(hydra.deleteMemories).toHaveBeenCalledWith({
      collection: "col_i1",
      ids: ["mem_1"],
    });
  });

  it("treats already-deleted as done", async () => {
    hydra.deleteMemories.mockRejectedValueOnce(
      new hydra.HydraError("nope", 404),
    );
    await expect(removeMemory("i1", "mem_1")).resolves.toBeUndefined();
  });
});

describe("rememberInHydra", () => {
  it("tags compaction summaries as General and never throws", async () => {
    hydra.ingest.mockResolvedValueOnce({ saved: 1, ids: ["a"], errors: [] });
    await expect(
      rememberInHydra("i1", ["summary"], { infer: true }),
    ).resolves.toBe(1);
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

  it("copies every Neon memory in batches with stable ids, saving progress, then marks it done", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    hydra.db.memory.findMany
      .mockResolvedValueOnce([
        { id: "a", content: "one", category: "sales" },
        { id: "b", content: "two", category: "general" },
      ])
      .mockResolvedValueOnce([
        { id: "c", content: "three", category: "product" },
      ]);
    hydra.saveMany.mockResolvedValue({
      ids: ["x"],
      errors: [],
      unacknowledged: 0,
    });

    await migrateLegacyMemories("i1");

    expect(hydra.saveMany.mock.calls.map((c) => c[0].items)).toEqual([
      [
        { id: "mem_a", text: "one", bucket: "sales" },
        { id: "mem_b", text: "two", bucket: "general" },
      ],
      [{ id: "mem_c", text: "three", bucket: "product" }],
    ]);
    expect(hydra.db.memory.findMany.mock.calls[1]![0]).toMatchObject({
      cursor: { id: "b" },
      skip: 1,
    });
    const updates = hydra.db.composioClawInstance.update.mock.calls.map(
      (c) => (c[0] as { data: Record<string, string | Date | null> }).data,
    );
    // Progress after each batch, then done with the cursor cleared.
    expect(updates[0]).toEqual({ hydraMemoryMigrationCursor: "b" });
    expect(updates[1]).toEqual({ hydraMemoryMigrationCursor: "c" });
    expect(updates[2]!.hydraMemoryMigratedAt).toBeInstanceOf(Date);
    expect(updates[2]!.hydraMemoryMigrationCursor).toBeNull();
  });

  it("resumes from the saved cursor instead of starting over", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: "b",
    });
    hydra.db.memory.findMany.mockResolvedValueOnce([
      { id: "c", content: "three", category: "general" },
    ]);
    hydra.saveMany.mockResolvedValueOnce({
      ids: ["x"],
      errors: [],
      unacknowledged: 0,
    });
    await migrateLegacyMemories("i1");
    expect(hydra.db.memory.findMany.mock.calls[0]![0]).toMatchObject({
      cursor: { id: "b" },
      skip: 1,
    });
  });

  it("stops at its time budget, leaving the cursor for the next call", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    await migrateLegacyMemories("i1", -1);
    expect(hydra.db.memory.findMany).not.toHaveBeenCalled();
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });

  it("retries a batch HydraDB didn't fully confirm", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    hydra.db.memory.findMany.mockResolvedValueOnce([
      { id: "a", content: "one", category: "sales" },
    ]);
    hydra.saveMany.mockResolvedValueOnce({
      ids: [],
      errors: [],
      unacknowledged: 1,
    });
    await expect(migrateLegacyMemories("i1")).rejects.toThrow("not confirmed");
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });

  it("runs once at a time per instance", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValue({
      hydraMemoryMigratedAt: new Date(),
    });
    await Promise.all([
      migrateLegacyMemories("i1"),
      migrateLegacyMemories("i1"),
    ]);
    expect(hydra.db.composioClawInstance.findUnique).toHaveBeenCalledTimes(1);
  });

  it("skips rows HydraDB permanently rejects instead of staying unmigrated forever", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
    });
    hydra.db.memory.findMany.mockResolvedValueOnce([
      { id: "a", content: "one", category: "sales" },
    ]);
    hydra.saveMany.mockResolvedValueOnce({
      ids: [],
      errors: ["too long"],
      unacknowledged: 0,
    });

    await migrateLegacyMemories("i1");
    expect(hydra.db.composioClawInstance.update).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("leaves the flag unset on a transport failure, so it retries later", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
    });
    hydra.db.memory.findMany.mockResolvedValueOnce([
      { id: "a", content: "one", category: "sales" },
    ]);
    hydra.saveMany.mockRejectedValueOnce(new hydra.HydraError("down", 503));

    await expect(migrateLegacyMemories("i1")).rejects.toThrow("down");
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });
});

describe("mergeRecall", () => {
  it("keeps primary order, drops near-duplicates, and caps the total", () => {
    expect(mergeRecall(["A", "b"], [" a ", "C", "D"], 3)).toEqual([
      "A",
      "b",
      "C",
    ]);
  });

  it("ignores blank entries", () => {
    expect(mergeRecall(["", "  "], ["x"], 5)).toEqual(["x"]);
  });
});
