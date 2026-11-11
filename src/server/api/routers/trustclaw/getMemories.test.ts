import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  bucketFindMany: vi.fn(),
  list: vi.fn(),
  query: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    memoryBucket: { findMany: mocks.bucketFindMany },
  },
}));
vi.mock("~/server/clients/hydradb", () => ({
  HYDRA_MAX_LIST_PAGE_SIZE: 100,
  isHydraConfigured: () => true,
  hydraCollectionFor: (id: string) => `col_${id}`,
  hydraListMemories: mocks.list,
  hydraQuery: mocks.query,
}));
vi.mock("./bucket-service", () => ({ ensureBucketsSeeded: vi.fn() }));
vi.mock("./agent/tools/hydra-memory", () => ({
  effectiveBucket: (tag: string | undefined, known: Set<string>) =>
    tag && known.has(tag) ? tag : "general",
  migrateLegacyMemories: vi.fn().mockResolvedValue(undefined),
  searchMemories: vi.fn(),
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getMemories } from "./getMemories";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getMemories }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

function page(
  buckets: Array<string | undefined>,
  hasNext: boolean,
  offset = 0,
) {
  return {
    items: buckets.map((bucket, i) => ({
      id: `mem_${offset + i}`,
      text: `memory ${offset + i}`,
      bucket,
    })),
    hasNext,
    total: 300,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.bucketFindMany.mockResolvedValue([
    { slug: "general" },
    { slug: "sales" },
  ]);
});

describe("getMemories", () => {
  it("lists one page newest first with the total", async () => {
    mocks.list.mockResolvedValueOnce(page(["sales", undefined], true));
    const out = await caller.getMemories({ limit: 2 });
    expect(out.items.map((m) => m.category)).toEqual(["sales", "general"]);
    expect(out.nextCursor).toBe("2");
    expect(out.total).toBe(300);
    expect(mocks.list).toHaveBeenCalledWith({
      collection: "col_inst_1",
      page: 1,
      pageSize: 2,
    });
  });

  it("keeps reading pages until a General page fills", async () => {
    mocks.list
      .mockResolvedValueOnce(page(["sales", "sales", undefined], true, 0))
      .mockResolvedValueOnce(page(["sales", "gone", "sales"], true, 3))
      .mockResolvedValueOnce(page(["general"], false, 6));
    const out = await caller.getMemories({ limit: 3, bucket: "general" });
    expect(out.items.map((m) => m.id)).toEqual(["mem_2", "mem_4", "mem_6"]);
    expect(out.nextCursor).toBeUndefined();
    expect(out.total).toBeNull();
    // General can't be filtered in HydraDB; full pages are read instead.
    expect(mocks.list).toHaveBeenNthCalledWith(1, {
      collection: "col_inst_1",
      page: 1,
      pageSize: 100,
    });
  });

  it("filters other buckets in HydraDB and stops at the scan bound", async () => {
    mocks.list.mockResolvedValue(page(["general"], true));
    const out = await caller.getMemories({
      limit: 50,
      bucket: "sales",
      cursor: "3",
    });
    expect(out.items).toEqual([]);
    expect(mocks.list).toHaveBeenCalledTimes(5);
    expect(mocks.list).toHaveBeenLastCalledWith({
      collection: "col_inst_1",
      page: 7,
      pageSize: 100,
      bucket: "sales",
    });
    expect(out.nextCursor).toBe("8");
  });
});
