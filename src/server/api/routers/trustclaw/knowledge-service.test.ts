import { beforeEach, describe, expect, it, vi } from "vitest";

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
type UpsertArg = {
  where: { instanceId_hydraId: { instanceId: string; hydraId: string } };
  create: Row;
  update: Row;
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
  return {
    HydraError,
    WebFetchError,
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
    status: vi.fn(),
    fetchPage: vi.fn(),
    db: {
      knowledgeSource: {
        create: vi.fn<(args: { data: Row }) => Promise<Row>>(),
        upsert: vi.fn<(args: UpsertArg) => Promise<Row>>(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      memoryBucket: { findUnique: vi.fn(), findMany: vi.fn() },
    },
  };
});

vi.mock("~/server/clients/hydradb", () => ({
  HydraError: m.HydraError,
  isHydraConfigured: () => m.configured,
  hydraCollectionFor: (id: string) => `col_${id}`,
  hydraIngestKnowledgeFile: m.ingestFile,
  hydraIngestAppKnowledge: m.ingestApp,
  hydraDeleteKnowledge: m.deleteKnowledge,
  hydraKnowledgeStatus: m.status,
}));
vi.mock("~/server/clients/web-fetch", () => ({
  fetchPublicPage: m.fetchPage,
  WebFetchError: m.WebFetchError,
}));
vi.mock("~/server/clients/db", () => ({ db: m.db }));
vi.mock("./bucket-service", () => ({ ensureBucketsSeeded: vi.fn() }));

import {
  appHydraId,
  deleteKnowledgeSourceRow,
  ingestAppContent,
  ingestUploadedFile,
  ingestUrl,
  normalizeSourceUrl,
  syncDueUrlSources,
  urlHydraId,
} from "./knowledge-service";

function file(name: string, bytes: number): File {
  return new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.configured = true;
  m.db.memoryBucket.findUnique.mockResolvedValue({ slug: "sales" });
  m.db.knowledgeSource.create.mockImplementation(({ data }: { data: object }) =>
    Promise.resolve({ id: "row1", ...data }),
  );
  m.db.knowledgeSource.upsert.mockImplementation(
    ({ create }: { create: object }) =>
      Promise.resolve({ id: "row1", ...create }),
  );
  vi.spyOn(console, "error").mockImplementation(() => undefined);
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
  it("needs HydraDB", async () => {
    m.configured = false;
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file("a.pdf", 10) }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it.each([
    ["empty.pdf", 0, "BAD_REQUEST"],
    ["big.pdf", 4 * 1024 * 1024 + 1, "PAYLOAD_TOO_LARGE"],
    ["tool.exe", 10, "BAD_REQUEST"],
  ])("rejects %s", async (name, size, code) => {
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file(name, size) }),
    ).rejects.toMatchObject({ code });
    expect(m.ingestFile).not.toHaveBeenCalled();
  });

  it("records nothing when HydraDB refuses the upload", async () => {
    m.ingestFile.mockRejectedValueOnce(new Error("hydra down"));
    await expect(
      ingestUploadedFile({ instanceId: "i1", file: file("a.pdf", 10) }),
    ).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(m.db.knowledgeSource.create).not.toHaveBeenCalled();
  });

  it("stores the file in HydraDB and only bookkeeping in Neon", async () => {
    m.ingestFile.mockImplementationOnce(({ id }) =>
      Promise.resolve({ id, status: "queued" }),
    );
    await ingestUploadedFile({
      instanceId: "i1",
      bucketSlug: "sales",
      file: file("deck.pdf", 10),
    });

    expect(m.ingestFile).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "col_i1", fileName: "deck.pdf" }),
    );
    const data = m.db.knowledgeSource.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      instanceId: "i1",
      bucketSlug: "sales",
      kind: "file",
      status: "queued",
      sizeBytes: 10,
    });
    // No file bytes or extracted content in the operational store.
    expect(Object.values(data).some((v) => v instanceof Blob)).toBe(false);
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
  });

  it("refuses pages with no readable text", async () => {
    m.fetchPage.mockResolvedValueOnce({
      kind: "text",
      finalUrl: "https://example.com/",
      title: "App",
      text: "   ",
    });
    await expect(
      ingestUrl({
        instanceId: "i1",
        url: "https://example.com/",
        syncDaily: false,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(m.ingestApp).not.toHaveBeenCalled();
  });

  it("ingests page text as a webpage source and upserts on the stable id", async () => {
    m.fetchPage.mockResolvedValueOnce({
      kind: "text",
      finalUrl: "https://example.com/pricing",
      title: "Pricing",
      text: "Three tiers",
    });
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
    const call = m.db.knowledgeSource.upsert.mock.calls[0]![0];
    expect(call.where).toEqual({
      instanceId_hydraId: { instanceId: "i1", hydraId },
    });
    expect(call.create).toMatchObject({
      kind: "url",
      syncDaily: true,
      status: "processing",
    });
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
    expect(m.db.knowledgeSource.upsert.mock.calls[0]![0].create).toMatchObject({
      kind: "app",
      appType: "notion",
      bucketSlug: "general",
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
    expect(m.db.knowledgeSource.delete).toHaveBeenCalledWith({
      where: { id: "row1" },
    });
  });

  it("treats already-gone in HydraDB as success", async () => {
    m.deleteKnowledge.mockRejectedValueOnce(new m.HydraError("not found", 404));
    await deleteKnowledgeSourceRow("i1", "row1");
    expect(m.db.knowledgeSource.delete).toHaveBeenCalled();
  });

  it("keeps the row when HydraDB fails, so nothing is orphaned", async () => {
    m.deleteKnowledge.mockRejectedValueOnce(new m.HydraError("boom", 500));
    await expect(deleteKnowledgeSourceRow("i1", "row1")).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    expect(m.db.knowledgeSource.delete).not.toHaveBeenCalled();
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
    m.fetchPage
      .mockRejectedValueOnce(new m.WebFetchError("dead.example answered 500."))
      .mockResolvedValueOnce({
        kind: "text",
        finalUrl: "https://ok.example/",
        title: "OK",
        text: "fine",
      });
    m.ingestApp.mockResolvedValueOnce({ id: "b", status: "queued" });

    await expect(syncDueUrlSources(now)).resolves.toBe(1);
    expect(m.db.knowledgeSource.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: {
        status: "failed",
        error: "dead.example answered 500.",
        lastSyncedAt: now,
      },
    });
  });

  it("does nothing without HydraDB", async () => {
    m.configured = false;
    await expect(syncDueUrlSources(new Date())).resolves.toBe(0);
    expect(m.db.knowledgeSource.findMany).not.toHaveBeenCalled();
  });
});
