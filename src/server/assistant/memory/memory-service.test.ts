import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory HydraDB: items by id in one collection, exact-match metadata
// filters, naive relevance by word overlap, plus what HydraDB derives from
// an item (extra chunks sharing its id, graph relations attributed to it).
// Enough to prove that a save, correction or forget is what the very next
// recall sees, derived content included.
const fake = vi.hoisted(() => {
  class HydraError extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
      this.name = "HydraError";
    }
  }
  const store = new Map<
    string,
    { text: string; metadata: Record<string, string>; indexing: boolean }
  >();
  const derived = new Map<string, string[]>();
  const relations = new Map<string, number>();
  const queries: string[] = [];
  // When set, a delete drops the item but leaves its derived chunks and
  // relations behind, like a store that doesn't cascade.
  const leaveDerivedRef = { value: false };
  return {
    HydraError,
    store,
    derived,
    relations,
    queries,
    leaveDerivedRef,
    configured: true,
    save: vi.fn(
      async (params: {
        collection: string;
        items: {
          id: string;
          text: string;
          bucket: string;
          metadata?: Record<string, string>;
        }[];
      }) => {
        for (const item of params.items) {
          store.set(item.id, {
            text: item.text,
            metadata: { ...item.metadata, bucket: item.bucket },
            indexing: false,
          });
          derived.set(item.id, [`Derived fact: ${item.text}`]);
          relations.set(item.id, 1);
        }
        return {
          ids: params.items.map((i) => i.id),
          errors: [],
          unacknowledged: 0,
        };
      },
    ),
    query: vi.fn(
      async (params: {
        query: string;
        collection: string;
        additionalMetadataFilter?: Record<string, string>;
        maxResults?: number;
      }) => {
        queries.push(params.query);
        const words = params.query.toLowerCase().split(/\W+/).filter(Boolean);
        const score = (text: string) =>
          words.filter((w) => text.toLowerCase().includes(w)).length /
          Math.max(1, words.length);
        const hits = [...store.entries()]
          .filter(([, item]) =>
            Object.entries(params.additionalMetadataFilter ?? {}).every(
              ([key, value]) => item.metadata[key] === value,
            ),
          )
          .flatMap(([id, item]) =>
            [item.text, ...(derived.get(id) ?? [])]
              .filter((content) => content.length > 0)
              .map((content) => ({
                content,
                sourceId: id.replace(/__shadow$/, ""),
                relevance: score(content),
                bucket: item.metadata.bucket,
                metadata: item.metadata,
              })),
          )
          .filter((hit) => hit.relevance > 0)
          .sort((a, b) => b.relevance - a.relevance)
          .slice(0, params.maxResults ?? 10);
        return { hits };
      },
    ),
    remove: vi.fn(async (params: { collection: string; ids: string[] }) => {
      let deleted = 0;
      for (const id of params.ids) {
        const item = store.get(id);
        if (!item) throw new HydraError("not found", 404);
        if (item.indexing) throw new HydraError("still indexing", 409);
        if (leaveDerivedRef.value) {
          store.set(`${id}__shadow`, { ...item, text: "" });
          derived.set(`${id}__shadow`, derived.get(id) ?? []);
        } else {
          relations.delete(id);
        }
        derived.delete(id);
        store.delete(id);
        deleted += 1;
      }
      return deleted;
    }),
  };
});

vi.mock("~/server/clients/hydradb", () => ({
  HydraError: fake.HydraError,
  HYDRA_MAX_MEMORY_BATCH: 50,
  isHydraConfigured: () => fake.configured,
  hydraCollectionFor: (instanceId: string) => `collection_${instanceId}`,
  hydraSaveMemories: fake.save,
  hydraSaveMemory: async (params: {
    collection: string;
    id: string;
    text: string;
    bucket: string;
    metadata?: Record<string, string>;
  }) => {
    const { collection, ...item } = params;
    const { ids } = await fake.save({ collection, items: [item] });
    return ids[0]!;
  },
  hydraQuery: fake.query,
  hydraDeleteMemories: fake.remove,
  hydraIngestMemories: vi.fn(),
  hydraRelations: async (params: { sourceId?: string }) => ({
    relations: Array.from(
      { length: fake.relations.get(params.sourceId ?? "") ?? 0 },
      () => ({ subject: "s", predicate: "p", object: "o" }),
    ),
    truncated: false,
  }),
}));
const dbMock = vi.hoisted(() => ({
  instance: vi.fn(),
  bucketCount: vi.fn(),
  bucketCreateMany: vi.fn(),
  bucketFindMany: vi.fn(),
  memoryDeleteMany: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: dbMock.instance },
    memoryBucket: {
      count: dbMock.bucketCount,
      createMany: dbMock.bucketCreateMany,
      findMany: dbMock.bucketFindMany,
    },
    memory: { deleteMany: dbMock.memoryDeleteMany },
  },
}));

import {
  correctAssistantMemory,
  forgetAssistantMemory,
  recallAssistantMemories,
  saveAssistantMemory,
} from "./memory-service";

beforeEach(() => {
  vi.clearAllMocks();
  fake.store.clear();
  fake.derived.clear();
  fake.relations.clear();
  fake.queries.length = 0;
  fake.leaveDerivedRef.value = false;
  fake.configured = true;
  dbMock.instance.mockResolvedValue({ id: "instance_a" });
  dbMock.bucketCount.mockResolvedValue(2);
  dbMock.bucketFindMany.mockResolvedValue([
    { slug: "general" },
    { slug: "product" },
  ]);
  dbMock.memoryDeleteMany.mockResolvedValue({ count: 0 });
});

const texts = (items: { text: string }[]) => items.map((item) => item.text);
const recall = (query: string) =>
  recallAssistantMemories("user_a", { query, limit: 5 });

describe("Assistant memory", () => {
  it("saves with positive provenance in the caller's own collection, confirms it on recall, and recalls it by id", async () => {
    const { item, verification } = await saveAssistantMemory("user_a", {
      text: "Sam prefers Tuesday calls",
    });
    expect(item).toMatchObject({
      text: "Sam prefers Tuesday calls",
      bucket: "general",
      provenance: {
        origin: "assistant",
        source: "assistant_page",
        authorizedBy: "user_a",
        correctedAt: null,
      },
      tainted: true,
    });
    expect(item.id).toMatch(/^mem_/);
    expect(verification).toEqual({
      status: "verified",
      present: true,
      staleHits: 0,
      notice: null,
    });
    expect(fake.save.mock.calls[0]?.[0].collection).toBe(
      "collection_instance_a",
    );
    expect(fake.store.get(item.id)?.metadata).toMatchObject({
      bucket: "general",
      origin: "assistant",
      authorized_by: "user_a",
    });
    const result = await recall("Tuesday");
    expect(result.items.map((i) => [i.id, i.text])).toEqual([
      [item.id, "Sam prefers Tuesday calls"],
      [item.id, "Derived fact: Sam prefers Tuesday calls"],
    ]);
    expect(result.items[0]?.provenance?.authorizedBy).toBe("user_a");
    expect(result.unbound).toBe(0);
  });

  it("labels items without positive provenance as unknown instead of guessing", async () => {
    fake.store.set("mem_legacy", {
      text: "Tuesday legacy note",
      metadata: { bucket: "general" },
      indexing: false,
    });
    fake.store.set("mem_other", {
      text: "Tuesday saved by someone else",
      metadata: {
        bucket: "general",
        origin: "assistant",
        source: "assistant_page",
        authorized_by: "user_b",
        authorized_at: "2026-10-21T10:00:00.000Z",
      },
      indexing: false,
    });
    const result = await recall("Tuesday");
    expect(result.items.map((i) => [i.id, i.provenance])).toEqual([
      ["mem_legacy", null],
      ["mem_other", null],
    ]);
  });

  it("a correction replaces the item in place: the next recall has the new text under the same id, derived content follows, and the old text is gone", async () => {
    const { item } = await saveAssistantMemory("user_a", {
      text: "Sam prefers Tuesday calls",
    });
    expect(texts((await recall("Sam calls")).items)).toContain(
      "Sam prefers Tuesday calls",
    );

    const corrected = await correctAssistantMemory("user_a", {
      id: item.id,
      text: "Sam prefers Thursday calls",
      previousText: "Sam prefers Tuesday calls",
      confirm: true,
    });
    expect(corrected.item).toMatchObject({
      id: item.id,
      text: "Sam prefers Thursday calls",
      provenance: { authorizedBy: "user_a" },
    });
    expect(corrected.item.provenance?.correctedAt).not.toBeNull();
    expect(corrected.verification).toEqual({
      status: "verified",
      present: true,
      staleHits: 0,
      notice: null,
    });
    expect(fake.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        collection: "collection_instance_a",
        items: [
          expect.objectContaining({
            id: item.id,
            text: "Sam prefers Thursday calls",
          }),
        ],
      }),
    );

    const after = await recall("Sam calls");
    expect(after.items.map((i) => [i.id, i.text])).toEqual([
      [item.id, "Sam prefers Thursday calls"],
      [item.id, "Derived fact: Sam prefers Thursday calls"],
    ]);
    expect(texts(after.items).join(" ")).not.toContain("Tuesday");
    expect((await recall("Tuesday")).items).toEqual([]);
    expect(fake.store.size).toBe(1);
  });

  it("reports a correction as stale when a copy of the old text still comes back", async () => {
    const { item } = await saveAssistantMemory("user_a", {
      text: "Sam prefers Tuesday calls",
    });
    fake.store.set("mem_copy", {
      text: "Sam prefers Tuesday calls",
      metadata: { bucket: "general" },
      indexing: false,
    });
    const corrected = await correctAssistantMemory("user_a", {
      id: item.id,
      text: "Sam prefers Thursday calls",
      previousText: "Sam prefers Tuesday calls",
      confirm: true,
    });
    expect(corrected.verification).toMatchObject({
      status: "stale",
      present: true,
      staleHits: 1,
    });
  });

  it("a forget removes exactly the chosen id with its derived content, and the next recall no longer returns any of it", async () => {
    const keep = await saveAssistantMemory("user_a", {
      text: "Keep: Tuesday standup",
    });
    const drop = await saveAssistantMemory("user_a", {
      text: "Drop: Tuesday dentist",
    });
    expect(fake.relations.get(drop.item.id)).toBe(1);
    await expect(
      forgetAssistantMemory("user_a", {
        id: drop.item.id,
        text: "Drop: Tuesday dentist",
        confirm: true,
      }),
    ).resolves.toEqual({
      id: drop.item.id,
      forgotten: true,
      verification: {
        status: "gone",
        residualHits: 0,
        residualRelations: 0,
        notice: null,
      },
    });
    expect(fake.remove).toHaveBeenCalledExactlyOnceWith({
      collection: "collection_instance_a",
      ids: [drop.item.id],
    });
    const result = await recall("Tuesday");
    expect(result.items.map((i) => i.id)).toEqual([keep.item.id, keep.item.id]);
    expect(texts(result.items).join(" ")).not.toContain("dentist");
    expect(dbMock.memoryDeleteMany).toHaveBeenCalledWith({
      where: {
        id: drop.item.id.slice("mem_".length),
        instanceId: "instance_a",
      },
    });
  });

  it("detects derived content or relations that survive a forget instead of claiming it is gone", async () => {
    const { item } = await saveAssistantMemory("user_a", {
      text: "Drop: Tuesday dentist",
    });
    fake.leaveDerivedRef.value = true;
    const result = await forgetAssistantMemory("user_a", {
      id: item.id,
      text: "Drop: Tuesday dentist",
      confirm: true,
    });
    expect(result.verification).toMatchObject({
      status: "residual",
      residualHits: 1,
      residualRelations: 1,
    });
    expect(result.verification.notice).toContain("still came back");

    fake.leaveDerivedRef.value = false;
    const { item: second } = await saveAssistantMemory("user_a", {
      text: "Second: Tuesday",
    });
    const graphOnly = await forgetAssistantMemory("user_a", {
      id: second.id,
      confirm: true,
    });
    expect(graphOnly.verification).toMatchObject({
      status: "gone",
      residualRelations: 0,
    });
    expect(graphOnly.verification.notice).toContain("graph only");
  });

  it("every recall queries HydraDB afresh; nothing is served from a cache", async () => {
    await saveAssistantMemory("user_a", { text: "Tuesday one" });
    fake.query.mockClear();
    fake.queries.length = 0;
    await recall("Tuesday");
    await recall("Tuesday");
    expect(fake.query.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fake.queries.every((q) => q === "Tuesday")).toBe(true);
  });

  it("refuses to claim a forget or correction that HydraDB did not perform", async () => {
    const { item } = await saveAssistantMemory("user_a", {
      text: "Tuesday pending",
    });
    fake.store.get(item.id)!.indexing = true;
    await expect(
      forgetAssistantMemory("user_a", { id: item.id, confirm: true }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.store.has(item.id)).toBe(true);
    // An id that was never one of the user's items is not an error to hide,
    // and never touches another id.
    await expect(
      forgetAssistantMemory("user_a", { id: "mem_nope", confirm: true }),
    ).resolves.toMatchObject({
      id: "mem_nope",
      forgotten: true,
      verification: { status: "gone" },
    });
    expect(fake.store.has(item.id)).toBe(true);
    fake.save.mockResolvedValueOnce({
      ids: ["mem_elsewhere"],
      errors: [],
      unacknowledged: 0,
    });
    await expect(
      correctAssistantMemory("user_a", {
        id: item.id,
        text: "new",
        confirm: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    fake.save.mockRejectedValueOnce(new fake.HydraError("boom secret", 500));
    const error = await saveAssistantMemory("user_a", { text: "x" }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "BAD_GATEWAY" });
    expect(String((error as Error).message)).not.toContain("secret");
  });

  it("reports a write it could not confirm on recall as unverified, not as verified", async () => {
    fake.query.mockRejectedValueOnce(new fake.HydraError("query down", 500));
    const { verification } = await saveAssistantMemory("user_a", {
      text: "Tuesday unconfirmed",
    });
    expect(verification).toMatchObject({
      status: "unverified",
      present: false,
    });
    const { item } = await saveAssistantMemory("user_a", { text: "Visible" });
    fake.derived.delete(item.id);
    fake.store.delete(item.id);
    const again = await correctAssistantMemory("user_a", {
      id: item.id,
      text: "Visible again",
      previousText: "Visible",
      confirm: true,
    });
    expect(again.verification.status).toBe("verified");
  });

  it("is off without HydraDB and without an instance", async () => {
    fake.configured = false;
    await expect(
      saveAssistantMemory("user_a", { text: "x" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    fake.configured = true;
    dbMock.instance.mockResolvedValue(null);
    await expect(recall("x")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fake.query).not.toHaveBeenCalled();
  });
});
