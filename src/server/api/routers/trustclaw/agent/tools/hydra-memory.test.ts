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
type Stored = MemoryWrite & {
  metadata: Record<string, string>;
  updatedAt?: Date;
};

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
    },
    // This database's own memories (src/server/memory), in id order.
    stored: [] as Stored[],
    memoriesAfter:
      vi.fn<
        (
          owner: { instanceId: string },
          page: { after?: string; changedSince?: Date; limit: number },
        ) => Promise<Stored[]>
      >(),
    removeItems:
      vi.fn<
        (
          owner: { instanceId: string },
          kind: string,
          ids: string[],
        ) => Promise<number>
      >(),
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
vi.mock("~/server/memory", () => ({
  MAX_MEMORY_CHARS: 8_000,
  instanceOwner: (instanceId: string) => ({ instanceId }),
  memoriesAfter: hydra.memoriesAfter,
  removeItems: hydra.removeItems,
}));
vi.mock("../../bucket-service", () => ({ ensureBucketsSeeded: vi.fn() }));

import {
  effectiveBucket,
  migrateLegacyMemories,
  rememberInHydra,
  removeMemory,
  searchMemories,
  storeMemory,
} from "./hydra-memory";

const stored = (id: string, text: string, bucket: string): Stored => ({
  id,
  text,
  bucket,
  metadata: {},
});

beforeEach(() => {
  vi.clearAllMocks();
  hydra.configured = true;
  hydra.stored = [];
  hydra.memoriesAfter.mockImplementation(
    (_owner, { after = "", changedSince, limit }) =>
      Promise.resolve(
        hydra.stored
          .filter((m) => m.id > after)
          .filter(
            (m) => !changedSince || (m.updatedAt ?? new Date()) > changedSince,
          )
          .slice(0, limit),
      ),
  );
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
    expect(hydra.memoriesAfter).not.toHaveBeenCalled();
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

  it("removes it from this database first, so the copy can't bring it back", async () => {
    hydra.deleteMemories.mockRejectedValueOnce(
      new hydra.HydraError("down", 503),
    );
    await expect(removeMemory("i1", "mem_1")).rejects.toThrow("down");
    expect(hydra.removeItems).toHaveBeenCalledWith(
      { instanceId: "i1" },
      "memory",
      ["mem_1"],
    );
  });

  it("treats already-deleted as done", async () => {
    hydra.deleteMemories.mockRejectedValueOnce(
      new hydra.HydraError("nope", 404),
    );
    await expect(removeMemory("i1", "mem_1")).resolves.toBe(true);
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
    hydra.stored = [
      { ...stored("mem_a", "one", "sales"), updatedAt: new Date("2026-01-01") },
    ];
    await migrateLegacyMemories("i1");
    expect(hydra.saveMany).not.toHaveBeenCalled();
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });

  it("brings what was saved while HydraDB was off, and nothing else again", async () => {
    const lastCopy = new Date("2026-06-01");
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: lastCopy,
      hydraMemoryMigrationCursor: null,
    });
    const at = (id: string, day: string) => ({
      ...stored(id, `text of ${id}`, "general"),
      updatedAt: new Date(day),
    });
    hydra.stored = [
      at("mem_a", "2026-05-01"),
      at("mem_b", "2026-07-01"),
      at("mem_c", "2026-05-02"),
      at("mem_d", "2026-07-02"),
      at("mem_e", "2026-07-03"),
    ];
    hydra.saveMany.mockResolvedValue({
      ids: ["x"],
      errors: [],
      unacknowledged: 0,
    });
    const before = new Date();
    await migrateLegacyMemories("i1");
    expect(
      hydra.saveMany.mock.calls.flatMap((c) => c[0].items.map((i) => i.id)),
    ).toEqual(["mem_b", "mem_d", "mem_e"]);
    const last = hydra.db.composioClawInstance.update.mock.lastCall![0] as {
      data: { hydraMemoryMigratedAt: Date };
    };
    expect(last.data.hydraMemoryMigratedAt.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
  });

  it("copies every stored memory in batches with its id, bucket and tags, saving progress, then marks it done", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    hydra.stored = [
      { ...stored("mem_a", "one", "sales"), metadata: { source: "chat" } },
      stored("mem_b", "two", "general"),
      stored("mem_c", "three", "product"),
    ];
    hydra.saveMany.mockResolvedValue({
      ids: ["x"],
      errors: [],
      unacknowledged: 0,
    });

    await migrateLegacyMemories("i1");

    expect(hydra.saveMany.mock.calls.map((c) => c[0].items)).toEqual([
      [
        {
          id: "mem_a",
          text: "one",
          bucket: "sales",
          metadata: { source: "chat" },
        },
        stored("mem_b", "two", "general"),
      ],
      [stored("mem_c", "three", "product")],
    ]);
    for (const [owner] of hydra.memoriesAfter.mock.calls) {
      expect(owner).toEqual({ instanceId: "i1" });
    }
    const updates = hydra.db.composioClawInstance.update.mock.calls.map(
      (c) => (c[0] as { data: Record<string, string | Date | null> }).data,
    );
    // Progress after each batch, then done with the cursor cleared.
    expect(updates[0]).toEqual({ hydraMemoryMigrationCursor: "mem_b" });
    expect(updates[1]).toEqual({ hydraMemoryMigrationCursor: "mem_c" });
    expect(updates[2]!.hydraMemoryMigratedAt).toBeInstanceOf(Date);
    expect(updates[2]!.hydraMemoryMigrationCursor).toBeNull();
  });

  // The second is a cursor from before the built-in store: that copy starts over.
  it.each([
    ["mem_b", ["mem_c"]],
    ["cm3old", ["mem_a", "mem_b", "mem_c"]],
  ])("resumes from the saved cursor %s", async (cursor, copied) => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: cursor,
    });
    hydra.stored = ["mem_a", "mem_b", "mem_c"].map((id) =>
      stored(id, `text of ${id}`, "general"),
    );
    hydra.saveMany.mockResolvedValue({
      ids: ["x"],
      errors: [],
      unacknowledged: 0,
    });
    await migrateLegacyMemories("i1");
    expect(
      hydra.saveMany.mock.calls.flatMap((c) => c[0].items.map((i) => i.id)),
    ).toEqual(copied);
  });

  it("stops at its time budget, leaving the cursor for the next call", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    hydra.stored = [stored("mem_a", "one", "sales")];
    await migrateLegacyMemories("i1", -1);
    expect(hydra.saveMany).not.toHaveBeenCalled();
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });

  it("retries a batch HydraDB didn't fully confirm", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValueOnce({
      hydraMemoryMigratedAt: null,
      hydraMemoryMigrationCursor: null,
    });
    hydra.stored = [stored("mem_a", "one", "sales")];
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
    hydra.stored = [stored("mem_a", "one", "sales")];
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
    hydra.stored = [stored("mem_a", "one", "sales")];
    hydra.saveMany.mockRejectedValueOnce(new hydra.HydraError("down", 503));

    await expect(migrateLegacyMemories("i1")).rejects.toThrow("down");
    expect(hydra.db.composioClawInstance.update).not.toHaveBeenCalled();
  });
});
