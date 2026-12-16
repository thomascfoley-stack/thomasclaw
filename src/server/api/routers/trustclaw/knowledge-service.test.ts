import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Passages from "~/server/memory/passages";

type Row = Record<string, string | number | boolean | Date | null | undefined>;
type WriteResult = { id: string; status: string; error?: string };
type AppSourceArg = {
  collection: string;
  source: {
    id: string;
    title: string;
    type: string;
    text: string;
    additionalMetadata?: Record<string, string>;
  };
};
type Where = {
  id?: string;
  instanceId_hydraId?: { instanceId: string; hydraId: string };
};

const m = vi.hoisted(() => {
  class HydraError extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
    }
  }
  class WebFetchError extends Error {}
  class PrismaClientKnownRequestError extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
  }
  return {
    HydraError,
    WebFetchError,
    PrismaClientKnownRequestError,
    configured: true,
    ingestFile:
      vi.fn<
        (args: {
          id: string;
          collection: string;
          fileName: string;
        }) => Promise<WriteResult>
      >(),
    ingestApp: vi.fn<(args: AppSourceArg) => Promise<WriteResult>>(),
    deleteKnowledge:
      vi.fn<(args: { collection: string; ids: string[] }) => Promise<number>>(),
    status: vi.fn<
      (args: { collection: string; id: string }) => Promise<{
        status: string;
        found: boolean;
        error?: string;
      }>
    >(),
    fetchPage: vi.fn(),
    db: {
      knowledgeSource: {
        create: vi.fn<(args: { data: Row }) => Promise<{ id: string }>>(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn<(args: { where: Where; data: Row }) => Promise<Row>>(),
        updateMany:
          vi.fn<
            (args: {
              where: { id: string; updatedAt: Date };
              data: Row;
            }) => Promise<{ count: number }>
          >(),
        delete: vi.fn<(args: { where: { id: string } }) => Promise<Row>>(),
        deleteMany: vi.fn<(args: { where: { id: string } }) => Promise<Row>>(),
      },
      memoryBucket: { findUnique: vi.fn(), findMany: vi.fn() },
    },
    removeItems: vi.fn(),
  };
});

vi.mock("~/server/clients/hydradb", () => ({
  HydraError: m.HydraError,
  isHydraConfigured: () => m.configured,
  hydraCollectionFor: (id: string) => `col_${id}`,
  hydraIngestKnowledgeFile: m.ingestFile,
  hydraIngestTextDocument: m.ingestApp,
  hydraDeleteKnowledge: m.deleteKnowledge,
  hydraKnowledgeStatus: m.status,
}));
vi.mock("~/server/clients/web-fetch", () => ({
  fetchPublicPage: m.fetchPage,
  WebFetchError: m.WebFetchError,
}));
vi.mock("~/server/clients/db", () => ({ db: m.db }));
// Where the site has no HydraDB everything is in the built-in memory:
// knowledge.db.test.ts covers that against a real database.
vi.mock("~/server/memory", async () => ({
  instanceOwner: (instanceId: string) => ({ instanceId }),
  removeItems: m.removeItems,
  titleFrom: (
    await vi.importActual<typeof Passages>("~/server/memory/passages")
  ).titleFrom,
  withOwnerTransaction: (_owner: object, run: (tx: typeof m.db) => object) =>
    run(m.db),
}));
vi.mock("~/generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: m.PrismaClientKnownRequestError },
}));
vi.mock("./bucket-service", () => ({ ensureBucketsSeeded: vi.fn() }));

import {
  appHydraId,
  deleteKnowledgeSourceRow,
  ingestAppContent,
  ingestUploadedFile,
  ingestUrl,
  normalizeSourceUrl,
  refreshPendingStatuses,
  syncDueUrlSources,
  urlHydraId,
} from "./knowledge-service";

function file(name: string, bytes: number): File {
  return new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
}

const TEXT_PAGE = {
  kind: "text",
  finalUrl: "https://example.com/pricing",
  title: "Pricing",
  text: "Three tiers",
};

beforeEach(() => {
  vi.clearAllMocks();
  m.configured = true;
  m.db.memoryBucket.findUnique.mockResolvedValue({ slug: "sales" });
  m.db.knowledgeSource.findUnique.mockResolvedValue(null);
  m.db.knowledgeSource.create.mockResolvedValue({ id: "row1" });
  m.db.knowledgeSource.update.mockImplementation(({ data }) =>
    Promise.resolve({ id: "row1", ...data }),
  );
  m.db.knowledgeSource.delete.mockResolvedValue({ id: "row1" });
  m.db.knowledgeSource.updateMany.mockResolvedValue({ count: 1 });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("stable ids", () => {
  it("normalizes away the fragment so the same page maps to one source", () => {
    expect(normalizeSourceUrl(" https://example.com/a#top ")).toBe(
      "https://example.com/a",
    );
    expect(urlHydraId("i1", "https://example.com/a")).toBe(
      urlHydraId("i1", normalizeSourceUrl("https://example.com/a#x")),
    );
  });

  it("scopes ids to the instance", () => {
    expect(urlHydraId("i1", "https://x.com/")).not.toBe(
      urlHydraId("i2", "https://x.com/"),
    );
    expect(appHydraId("i1", "notion:abc")).not.toBe(
      appHydraId("i2", "notion:abc"),
    );
  });

  it("is stable for the same app item", () => {
    expect(appHydraId("i1", "notion:abc")).toBe(
      appHydraId("i1", " notion:abc "),
    );
    expect(appHydraId("i1", "notion:abc")).toMatch(/^ksapp_[0-9a-f]{32}$/);
  });
});

describe("ingestUploadedFile", () => {
  it.each([
    ["empty.pdf", 0, "BAD_REQUEST"],
    ["big.pdf", 4 * 1024 * 1024 + 1, "PAYLOAD_TOO_LARGE"],
    ["tool.exe", 10, "BAD_REQUEST"],
  ])("rejects %s", async (name, size, code) => {
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file(name, size) }),
    ).rejects.toMatchObject({ code });
    expect(m.ingestFile).not.toHaveBeenCalled();
    expect(m.db.knowledgeSource.create).not.toHaveBeenCalled();
  });

  it("records the row before calling HydraDB, so a killed function can't orphan content", async () => {
    const order: string[] = [];
    m.db.knowledgeSource.create.mockImplementationOnce(() => {
      order.push("neon");
      return Promise.resolve({ id: "row1" });
    });
    m.ingestFile.mockImplementationOnce(({ id }) => {
      order.push("hydra");
      return Promise.resolve({ id, status: "queued" });
    });

    await ingestUploadedFile({
      instanceId: "i1",
      bucketSlug: "sales",
      file: file("deck.pdf", 10),
    });

    expect(order).toEqual(["neon", "hydra"]);
    const created = m.db.knowledgeSource.create.mock.calls[0]![0].data;
    expect(created).toMatchObject({
      instanceId: "i1",
      bucketSlug: "sales",
      kind: "file",
      status: "queued",
      sizeBytes: 10,
    });
    // No file bytes or extracted content in the operational store.
    expect(Object.values(created).some((v) => v instanceof Blob)).toBe(false);
    expect(m.db.knowledgeSource.update.mock.calls[0]![0].data).toMatchObject({
      status: "queued",
    });
  });

  it("drops the pending row when HydraDB definitely refuses the upload", async () => {
    m.ingestFile.mockRejectedValueOnce(
      new m.HydraError("unsupported file", 415),
    );
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file("a.pdf", 10) }),
    ).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(m.db.knowledgeSource.delete).toHaveBeenCalledWith({
      where: { id: "row1" },
    });
  });

  it.each([
    ["a timeout", new Error("The operation was aborted due to timeout")],
    ["a 5xx", new m.HydraError("upstream", 502)],
    ["a rate limit", new m.HydraError("slow down", 429)],
  ])(
    "keeps a removable failed row after %s (it may have landed)",
    async (_, err) => {
      m.ingestFile.mockRejectedValueOnce(err);
      await expect(
        ingestUploadedFile({ instanceId: "i1", file: file("a.pdf", 10) }),
      ).rejects.toMatchObject({ code: "BAD_GATEWAY" });
      expect(m.db.knowledgeSource.delete).not.toHaveBeenCalled();
      expect(m.db.knowledgeSource.update.mock.calls[0]![0]).toMatchObject({
        where: { id: "row1" },
        data: { status: "failed" },
      });
    },
  );

  it("takes the content back out of HydraDB when the row was removed mid-upload", async () => {
    m.ingestFile.mockImplementationOnce(({ id }) =>
      Promise.resolve({ id, status: "queued" }),
    );
    m.db.knowledgeSource.update.mockRejectedValueOnce(
      new m.PrismaClientKnownRequestError("gone", "P2025"),
    );
    m.deleteKnowledge.mockResolvedValueOnce(1);
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file("a.pdf", 10) }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(m.deleteKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "col_i1" }),
    );
  });

  it("rejects an unknown bucket", async () => {
    m.db.memoryBucket.findUnique.mockResolvedValueOnce(null);
    m.db.memoryBucket.findMany.mockResolvedValueOnce([{ slug: "general" }]);
    await expect(
      ingestUploadedFile({
        instanceId: "i1",
        bucketSlug: "nope",
        file: file("a.pdf", 5),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("ingestUrl", () => {
  it("turns fetch failures into a readable BAD_REQUEST", async () => {
    m.fetchPage.mockRejectedValueOnce(
      new m.WebFetchError("That address isn't publicly reachable."),
    );
    await expect(
      ingestUrl({
        instanceId: "i1",
        url: "http://10.0.0.1/",
        syncDaily: false,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "That address isn't publicly reachable.",
    });
    expect(m.db.knowledgeSource.create).not.toHaveBeenCalled();
  });

  it("refuses pages with no readable text", async () => {
    m.fetchPage.mockResolvedValueOnce({ ...TEXT_PAGE, text: "   " });
    await expect(
      ingestUrl({
        instanceId: "i1",
        url: "https://example.com/",
        syncDaily: false,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(m.ingestApp).not.toHaveBeenCalled();
  });

  it("ingests page text as a webpage source under the stable id", async () => {
    m.fetchPage.mockResolvedValueOnce(TEXT_PAGE);
    m.ingestApp.mockResolvedValueOnce({ id: "x", status: "processing" });

    await ingestUrl({
      instanceId: "i1",
      bucketSlug: "sales",
      url: "https://example.com/pricing#faq",
      syncDaily: true,
    });

    const hydraId = urlHydraId("i1", "https://example.com/pricing");
    const ingested = m.ingestApp.mock.calls[0]![0];
    expect(ingested.collection).toBe("col_i1");
    expect(ingested.source).toMatchObject({
      id: hydraId,
      type: "webpage",
      text: "Three tiers",
      additionalMetadata: { bucket: "sales" },
    });
    expect(m.db.knowledgeSource.create.mock.calls[0]![0].data).toMatchObject({
      kind: "url",
      hydraId,
      syncDaily: true,
      status: "queued",
    });
    const update = m.db.knowledgeSource.update.mock.calls[0]![0];
    expect(update.where).toEqual({
      instanceId_hydraId: { instanceId: "i1", hydraId },
    });
    expect(update.data).toMatchObject({
      status: "processing",
      syncDaily: true,
    });
  });

  it("re-adding keeps the existing bucket and daily sync unless the caller chose them", async () => {
    m.db.knowledgeSource.findUnique.mockResolvedValueOnce({
      bucketSlug: "product",
      syncDaily: true,
    });
    m.fetchPage.mockResolvedValueOnce(TEXT_PAGE);
    m.ingestApp.mockResolvedValueOnce({ id: "x", status: "queued" });

    await ingestUrl({
      instanceId: "i1",
      url: "https://example.com/pricing",
      syncDaily: false,
    });

    // Existing row: no pending create, and nothing silently reset.
    expect(m.db.knowledgeSource.create).not.toHaveBeenCalled();
    expect(m.db.knowledgeSource.update.mock.calls[0]![0].data).toMatchObject({
      bucketSlug: "product",
      syncDaily: true,
    });
    expect(m.ingestApp.mock.calls[0]![0].source.additionalMetadata).toEqual({
      bucket: "product",
    });
  });

  it("writes into the row a concurrent add created first", async () => {
    m.db.knowledgeSource.create.mockRejectedValueOnce(
      new m.PrismaClientKnownRequestError("unique", "P2002"),
    );
    m.fetchPage.mockResolvedValueOnce(TEXT_PAGE);
    m.ingestApp.mockResolvedValueOnce({ id: "x", status: "queued" });
    await expect(
      ingestUrl({
        instanceId: "i1",
        url: "https://example.com/pricing",
        syncDaily: false,
      }),
    ).resolves.toBeDefined();
    expect(m.db.knowledgeSource.update).toHaveBeenCalled();
  });
});

describe("ingestAppContent", () => {
  it("files agent-fetched app content under a key-derived id", async () => {
    m.ingestApp.mockResolvedValueOnce({ id: "x", status: "queued" });
    await ingestAppContent({
      instanceId: "i1",
      title: "Roadmap",
      content: "Q4 goals",
      sourceKey: "notion:page-1",
      appType: "Notion",
    });
    expect(m.ingestApp.mock.calls[0]![0].source).toMatchObject({
      id: appHydraId("i1", "notion:page-1"),
      type: "notion",
    });
    expect(m.db.knowledgeSource.create.mock.calls[0]![0].data).toMatchObject({
      kind: "app",
      appType: "notion",
      bucketSlug: "general",
    });
  });

  it("a scheduled re-ingest without a bucket keeps the item where it was", async () => {
    m.db.knowledgeSource.findUnique.mockResolvedValueOnce({
      bucketSlug: "product",
    });
    m.ingestApp.mockResolvedValueOnce({ id: "x", status: "queued" });
    await ingestAppContent({
      instanceId: "i1",
      title: "Roadmap",
      content: "Q4 goals v2",
      sourceKey: "notion:page-1",
      appType: "notion",
    });
    expect(m.db.knowledgeSource.update.mock.calls[0]![0].data).toMatchObject({
      bucketSlug: "product",
    });
  });
});

describe("deleteKnowledgeSourceRow", () => {
  beforeEach(() => {
    m.db.knowledgeSource.findFirst.mockResolvedValue({
      id: "row1",
      hydraId: "ks_1",
    });
  });

  it("removes from HydraDB, then Neon", async () => {
    m.deleteKnowledge.mockResolvedValueOnce(1);
    await deleteKnowledgeSourceRow("i1", "row1");
    expect(m.deleteKnowledge).toHaveBeenCalledWith({
      collection: "col_i1",
      ids: ["ks_1"],
    });
    expect(m.removeItems).toHaveBeenCalledWith(
      { instanceId: "i1" },
      "document",
      ["ks_1"],
      m.db,
    );
    expect(m.db.knowledgeSource.deleteMany).toHaveBeenCalledWith({
      where: { id: "row1" },
    });
  });

  it("treats already-gone in HydraDB as success", async () => {
    m.deleteKnowledge.mockRejectedValueOnce(new m.HydraError("not found", 404));
    await deleteKnowledgeSourceRow("i1", "row1");
    expect(m.db.knowledgeSource.deleteMany).toHaveBeenCalled();
  });

  it("keeps the row and says retry when HydraDB is still indexing it", async () => {
    m.deleteKnowledge.mockRejectedValueOnce(new m.HydraError("indexing", 409));
    await expect(deleteKnowledgeSourceRow("i1", "row1")).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(m.db.knowledgeSource.deleteMany).not.toHaveBeenCalled();
  });

  it("keeps the row when HydraDB fails, so nothing is orphaned", async () => {
    m.deleteKnowledge.mockRejectedValueOnce(new m.HydraError("boom", 500));
    await expect(deleteKnowledgeSourceRow("i1", "row1")).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    expect(m.db.knowledgeSource.deleteMany).not.toHaveBeenCalled();
  });

  it("is NOT_FOUND for another user's source", async () => {
    m.db.knowledgeSource.findFirst.mockResolvedValueOnce(null);
    await expect(deleteKnowledgeSourceRow("i1", "other")).rejects.toMatchObject(
      {
        code: "NOT_FOUND",
      },
    );
  });
});

describe("refreshPendingStatuses", () => {
  const fresh = new Date();
  const old = new Date(Date.now() - 60 * 60 * 1000);
  const readAt = new Date("2026-09-28T10:00:00Z");

  function updatesById() {
    return new Map(
      m.db.knowledgeSource.updateMany.mock.calls.map((c) => [
        c[0].where.id,
        c[0],
      ]),
    );
  }

  it("applies changes only if the row is unchanged since it was read", async () => {
    m.db.knowledgeSource.findMany.mockResolvedValueOnce([
      {
        id: "a",
        hydraId: "ha",
        status: "queued",
        createdAt: fresh,
        updatedAt: readAt,
      },
      {
        id: "b",
        hydraId: "hb",
        status: "processing",
        createdAt: fresh,
        updatedAt: readAt,
      },
    ]);
    m.status.mockImplementation(({ id }) =>
      Promise.resolve(
        id === "ha"
          ? { status: "failed", found: true, error: "PARSE_ERROR" }
          : { status: "processing", found: true },
      ),
    );

    await refreshPendingStatuses("i1");

    const updates = updatesById();
    // Optimistic: a write that landed after the read makes this a no-op.
    expect(updates.get("a")).toEqual({
      where: { id: "a", updatedAt: readAt },
      data: { status: "failed", error: "PARSE_ERROR" },
    });
    // Unchanged still rotates to the back of the queue.
    expect(updates.get("b")!.data.updatedAt).toBeInstanceOf(Date);
  });

  it("leaves a not-yet-landed upload alone, and fails it once it clearly never will", async () => {
    m.db.knowledgeSource.findMany.mockResolvedValueOnce([
      {
        id: "inflight",
        hydraId: "h1",
        status: "queued",
        createdAt: fresh,
        updatedAt: readAt,
      },
      {
        id: "lost",
        hydraId: "h2",
        status: "queued",
        createdAt: old,
        updatedAt: readAt,
      },
    ]);
    m.status.mockResolvedValue({ status: "queued", found: false });

    await refreshPendingStatuses("i1");

    const updates = updatesById();
    expect(updates.get("inflight")!.data.status).toBeUndefined();
    expect(updates.get("lost")!.data).toMatchObject({ status: "failed" });
  });

  it("rotates a row whose status check failed", async () => {
    m.db.knowledgeSource.findMany.mockResolvedValueOnce([
      {
        id: "a",
        hydraId: "ha",
        status: "queued",
        createdAt: fresh,
        updatedAt: readAt,
      },
    ]);
    m.status.mockRejectedValueOnce(new Error("hydra down"));
    await refreshPendingStatuses("i1");
    expect(updatesById().get("a")!.data.updatedAt).toBeInstanceOf(Date);
  });
});

describe("syncDueUrlSources", () => {
  it("records a failure on the row and keeps going", async () => {
    const now = new Date("2026-09-28T12:00:00Z");
    m.db.knowledgeSource.findMany.mockResolvedValueOnce([
      {
        id: "a",
        instanceId: "i1",
        url: "https://dead.example/",
        bucketSlug: "general",
      },
      {
        id: "b",
        instanceId: "i1",
        url: "https://ok.example/",
        bucketSlug: "general",
      },
    ]);
    m.fetchPage.mockImplementation((url: string) =>
      url.includes("dead")
        ? Promise.reject(new m.WebFetchError("dead.example answered 500."))
        : Promise.resolve({
            ...TEXT_PAGE,
            finalUrl: url,
            title: "OK",
            text: "fine",
          }),
    );
    m.db.knowledgeSource.findUnique.mockResolvedValue({
      bucketSlug: "general",
      syncDaily: true,
    });
    m.ingestApp.mockResolvedValue({ id: "b", status: "queued" });

    await expect(syncDueUrlSources(now, Date.now() + 60_000)).resolves.toBe(1);
    expect(m.db.knowledgeSource.updateMany).toHaveBeenCalledWith({
      where: { id: "a" },
      data: {
        status: "failed",
        error: "dead.example answered 500.",
        lastSyncedAt: now,
      },
    });
  });

  it("warns instead of silently dropping links beyond one run's batch", async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({
      id: `r${i}`,
      instanceId: "i1",
      url: null,
      bucketSlug: "general",
    }));
    m.db.knowledgeSource.findMany.mockResolvedValueOnce(rows);
    await syncDueUrlSources(new Date());
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("more than 200"),
    );
  });

  it("starts nothing once the caller's deadline has passed", async () => {
    m.db.knowledgeSource.findMany.mockResolvedValueOnce([
      {
        id: "a",
        instanceId: "i1",
        url: "https://ok.example/",
        bucketSlug: "general",
      },
    ]);
    await expect(syncDueUrlSources(new Date(), Date.now() - 1)).resolves.toBe(
      0,
    );
    expect(m.fetchPage).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("deferred"),
    );
  });
});
