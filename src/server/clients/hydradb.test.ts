import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The client reads its config from ~/env at call time. Mock it so the tests
// control configuration without touching process.env or t3-env validation.
const mockEnv = vi.hoisted(() => ({
  env: {
    HYDRADB_API_KEY: "hk_test",
    HYDRADB_DATABASE: "db_test",
    HYDRADB_COLLECTION: undefined as string | undefined,
    HYDRADB_BASE_URL: undefined as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

import {
  HydraError,
  hydraCollectionFor,
  hydraDeleteCollection,
  hydraDeleteKnowledge,
  hydraDeleteMemories,
  hydraListMemories,
  hydraSaveMemories,
  hydraSaveMemory,
  HYDRA_ADDITIONAL_METADATA_MAX_BYTES,
  HYDRA_NO_RESULT_ERROR,
  hydraDocumentMetadata,
  hydraDocumentText,
  hydraIngestAppKnowledgeBatch,
  hydraIngestTextDocument,
  hydraIngestTextDocumentBatch,
  hydraIngestKnowledgeFile,
  hydraIngestMemories,
  hydraKnowledgeDownloadUrl,
  hydraKnowledgeStatus,
  hydraQuery,
  hydraRelationDetails,
  hydraRelations,
  isHydraConfigured,
  stripHydraDocumentHeader,
} from "./hydradb";

type FetchArgs = [input: string | URL | Request, init?: RequestInit];

function jsonResponse(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  mockEnv.env.HYDRADB_API_KEY = "hk_test";
  mockEnv.env.HYDRADB_DATABASE = "db_test";
  mockEnv.env.HYDRADB_COLLECTION = undefined;
  mockEnv.env.HYDRADB_BASE_URL = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function bodyText(body: BodyInit | null | undefined): string {
  if (typeof body === "string") return body;
  throw new Error("expected a string request body");
}

function formText(value: FormDataEntryValue | null): string {
  if (typeof value === "string") return value;
  throw new Error("expected a string form field");
}

function lastCall(): { url: URL; init: RequestInit; headers: Headers } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error("fetch was not called");
  const [input, init = {}] = call;
  const url =
    input instanceof URL
      ? input
      : new URL(typeof input === "string" ? input : input.url);
  return { url, init, headers: new Headers(init.headers) };
}

describe("isHydraConfigured", () => {
  it("requires both the key and the database", () => {
    expect(isHydraConfigured()).toBe(true);
    mockEnv.env.HYDRADB_DATABASE = "";
    expect(isHydraConfigured()).toBe(false);
    mockEnv.env.HYDRADB_DATABASE = "db_test";
    mockEnv.env.HYDRADB_API_KEY = "";
    expect(isHydraConfigured()).toBe(false);
  });
});

describe("hydraQuery", () => {
  it("posts a v2 query with bearer auth and maps chunks to hits", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        success: true,
        data: {
          chunks: [
            {
              chunk_uuid: "c1",
              id: "src-1",
              chunk_content: "HydraDB is a graph database on object storage.",
              source_type: "file",
              relevancy_score: 0.91234,
              source_last_updated_time: "2026-09-01T00:00:00Z",
            },
            { chunk_uuid: "c2", id: "src-2", chunk_content: "   " },
          ],
          sources: [{ id: "src-1", title: "Architecture notes" }],
        },
        error: null,
        meta: { request_id: "r1" },
      }),
    );

    const { hits } = await hydraQuery({
      query: "what is hydradb",
      maxResults: 3,
    });

    const { url, init, headers } = lastCall();
    expect(url.toString()).toBe("https://api.hydradb.com/query");
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer hk_test");
    expect(headers.get("API-Version")).toBe("2");
    expect(JSON.parse(bodyText(init.body))).toMatchObject({
      database: "db_test",
      query: "what is hydradb",
      type: "all",
      query_by: "hybrid",
      max_results: 3,
    });

    // Blank chunks are dropped; titles come from the chunk or the sources map.
    expect(hits).toEqual([
      {
        content: "HydraDB is a graph database on object storage.",
        title: "Architecture notes",
        sourceId: "src-1",
        sourceType: "file",
        relevance: 0.91,
        updatedAt: "2026-09-01T00:00:00Z",
      },
    ]);
  });

  it("honours the base URL and collection overrides and clamps max_results", async () => {
    mockEnv.env.HYDRADB_BASE_URL = "https://hydra.internal.example/";
    mockEnv.env.HYDRADB_COLLECTION = "agent";
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { chunks: [] } }));

    await hydraQuery({ query: "x", maxResults: 999 });

    const { url, init } = lastCall();
    expect(url.toString()).toBe("https://hydra.internal.example/query");
    expect(JSON.parse(bodyText(init.body))).toMatchObject({
      collection: "agent",
      max_results: 50,
    });
  });

  it("surfaces the API error message on non-2xx", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          data: null,
          error: { code: "DATABASE_NOT_FOUND", message: "no such database" },
        },
        404,
      ),
    );
    await expect(hydraQuery({ query: "x" })).rejects.toThrow(
      "no such database",
    );
  });

  it("refuses to run when unconfigured instead of sending an empty bearer", async () => {
    mockEnv.env.HYDRADB_API_KEY = "";
    await expect(hydraQuery({ query: "x" })).rejects.toThrow(/isn't set up/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("hydraRelations", () => {
  it("GETs /context/relations and flattens triplets to one row per predicate", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          relations: [
            {
              source: { entity_id: "e1", name: "HydraDB" },
              target: { entity_id: "e2", name: "Neo4j" },
              relations: [
                {
                  canonical_predicate: "compatible_with",
                  context: "speaks Bolt",
                  confidence: 0.876,
                },
                { raw_predicate: "compared to" },
              ],
            },
            {
              source: { entity_id: "e3", name: "" },
              target: { entity_id: "e4", name: "S3" },
              relations: [],
            },
          ],
          is_truncated: true,
        },
      }),
    );

    const { relations, truncated } = await hydraRelations({
      sourceId: "src-1",
      type: "knowledge",
      limit: 7,
    });

    const { url, init } = lastCall();
    expect(init.method).toBe("GET");
    expect(url.pathname).toBe("/context/relations");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      database: "db_test",
      id: "src-1",
      type: "knowledge",
      limit: "7",
    });
    expect(truncated).toBe(true);
    expect(relations).toEqual([
      {
        subject: "HydraDB",
        predicate: "compatible_with",
        object: "Neo4j",
        context: "speaks Bolt",
        confidence: 0.88,
        timestamp: undefined,
      },
      {
        subject: "HydraDB",
        predicate: "compared to",
        object: "Neo4j",
        context: undefined,
        confidence: undefined,
        timestamp: undefined,
      },
      { subject: "e3", predicate: "related_to", object: "S3" },
    ]);
  });
});

describe("hydraRelationDetails", () => {
  it("keeps entity types, chunk ids and the derived flag", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          relations: [
            {
              source: { name: "Ada", type: "person", provider: "" },
              target: { name: "HydraDB", type: null, provider: "gmail" },
              chunk_id: "turn_abc_0",
              relations: [
                {
                  canonical_predicate: "works_at",
                  chunk_id: "asrc_x_1",
                  synthesized: false,
                },
                { raw_predicate: "mentions", chunk_id: null },
              ],
            },
          ],
        },
      }),
    );

    const { relations, truncated } = await hydraRelationDetails({
      collection: "c1",
      type: "knowledge",
      limit: 50,
      timeoutMs: 30_000,
    });

    expect(truncated).toBe(false);
    expect(relations).toMatchObject([
      {
        subject: "Ada",
        object: "HydraDB",
        predicate: "works_at",
        subjectType: "person",
        objectType: undefined,
        provider: "gmail",
        chunkId: "asrc_x_1",
        synthesized: false,
      },
      { predicate: "mentions", chunkId: "turn_abc_0" },
    ]);
  });
});

describe("hydraIngestMemories", () => {
  it("posts multipart memories and reports saved ids", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          results: [
            { id: "m1", status: "queued" },
            { id: null, status: "failed", error: "too long" },
          ],
        },
      }),
    );

    const result = await hydraIngestMemories({
      texts: ["Thomas prefers dark mode", "  ", "Deploy target is Vercel"],
    });

    const { url, init } = lastCall();
    expect(url.pathname).toBe("/context/ingest");
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("type")).toBe("memory");
    expect(form.get("database")).toBe("db_test");
    expect(JSON.parse(formText(form.get("memories")))).toEqual([
      { text: "Thomas prefers dark mode" },
      { text: "Deploy target is Vercel" },
    ]);
    expect(result).toEqual({ saved: 1, ids: ["m1"], errors: ["too long"] });
  });

  it("is a no-op for empty input", async () => {
    const result = await hydraIngestMemories({ texts: ["", "   "] });
    expect(result).toEqual({ saved: 0, ids: [], errors: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("hydraCollectionFor", () => {
  it("partitions by instance, with HYDRADB_COLLECTION as an optional prefix", () => {
    expect(hydraCollectionFor("inst_1")).toBe("inst_1");
    mockEnv.env.HYDRADB_COLLECTION = "prod";
    expect(hydraCollectionFor("inst_1")).toBe("prod_inst_1");
  });
});

describe("per-turn recall options", () => {
  it("passes mode through on /query and infer through on ingest", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { chunks: [] } }));
    await hydraQuery({ query: "x", type: "memory", mode: "fast" });
    expect(JSON.parse(bodyText(lastCall().init.body))).toMatchObject({
      type: "memory",
      mode: "fast",
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { results: [{ id: "m1", status: "queued" }] } }),
    );
    await hydraIngestMemories({ texts: ["summary"], infer: true });
    const form = lastCall().init.body as FormData;
    expect(JSON.parse(formText(form.get("memories")))).toEqual([
      { text: "summary", infer: true },
    ]);
  });
});

describe("hydraQuery app-aware retrieval", () => {
  it("asks for app sources when searching knowledge", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { chunks: [] } }));
    await hydraQuery({ query: "pricing", type: "knowledge" });
    expect(JSON.parse(bodyText(lastCall().init.body))).toMatchObject({
      query_apps: true,
    });
  });

  it("leaves app sources out of memory-only recall", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { chunks: [] } }));
    await hydraQuery({ query: "pricing", type: "memory" });
    expect(JSON.parse(bodyText(lastCall().init.body))).not.toHaveProperty(
      "query_apps",
    );
  });
});

describe("hydraIngestKnowledgeFile", () => {
  it("uploads the file under our stable id with upsert", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { results: [{ id: "ks_1", status: "queued" }] } },
        202,
      ),
    );

    const result = await hydraIngestKnowledgeFile({
      id: "ks_1",
      collection: "col_a",
      file: new Blob(["hello"], { type: "text/plain" }),
      fileName: "notes.txt",
    });

    expect(result).toEqual({ id: "ks_1", status: "queued" });
    const { url, init } = lastCall();
    expect(url.pathname).toBe("/context/ingest");
    const form = init.body as FormData;
    expect(formText(form.get("type"))).toBe("knowledge");
    expect(formText(form.get("database"))).toBe("db_test");
    expect(formText(form.get("collection"))).toBe("col_a");
    expect(formText(form.get("upsert"))).toBe("true");
    expect(JSON.parse(formText(form.get("document_metadata")))).toEqual([
      { id: "ks_1" },
    ]);
    const doc = form.get("documents");
    expect(doc).toBeInstanceOf(File);
    expect((doc as File).name).toBe("notes.txt");
  });

  it("reports a per-item rejection as failed instead of throwing", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { results: [{ id: "ks_1", error: "unsupported" }] } },
        202,
      ),
    );
    const result = await hydraIngestKnowledgeFile({
      id: "ks_1",
      collection: "col_a",
      file: new Blob(["x"]),
      fileName: "a.bin",
    });
    expect(result).toEqual({
      id: "ks_1",
      status: "failed",
      error: "unsupported",
    });
  });
});

function formFile(value: FormDataEntryValue | null): File {
  if (value instanceof File) return value;
  throw new Error("expected a file form field");
}

const pricing = {
  id: "ksurl_1",
  title: "Pricing",
  type: "webpage",
  text: "Three tiers.",
  url: "https://example.com/pricing",
  timestamp: "2026-09-28T00:00:00.000Z",
  additionalMetadata: { bucket: "sales" },
};

describe("hydraIngestTextDocument", () => {
  it("uploads the text as a .txt document with only the allowed metadata keys", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { results: [{ id: "ksurl_1", status: "processing" }] } },
        202,
      ),
    );

    const result = await hydraIngestTextDocument({
      collection: "col_a",
      source: pricing,
    });

    expect(result).toEqual({ id: "ksurl_1", status: "processing" });
    const form = lastCall().init.body as FormData;
    expect(formText(form.get("type"))).toBe("knowledge");
    expect(formText(form.get("collection"))).toBe("col_a");
    expect(formText(form.get("upsert"))).toBe("true");
    expect(form.get("app_knowledge")).toBeNull();
    const file = formFile(form.get("documents"));
    expect(file.name).toBe("Pricing.txt");
    expect(file.type).toBe("text/plain");
    expect(await file.text()).toBe(
      "Title: Pricing\nType: webpage\nDate: 2026-09-28T00:00:00.000Z\nURL: https://example.com/pricing\n\nThree tiers.",
    );
    expect(JSON.parse(formText(form.get("document_metadata")))).toEqual([
      {
        id: "ksurl_1",
        additional_metadata: {
          bucket: "sales",
          doc_type: "webpage",
          timestamp: "2026-09-28T00:00:00.000Z",
          title: "Pricing",
          url: "https://example.com/pricing",
        },
      },
    ]);
  });

  it("reports an item that came back failed, and refuses a comma id", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { results: [{ id: "ksurl_1", status: "failed" }] } },
        202,
      ),
    );
    expect(
      await hydraIngestTextDocument({ collection: "col_a", source: pricing }),
    ).toEqual({
      id: "ksurl_1",
      status: "failed",
      error: "The memory service rejected the item",
    });
    await expect(
      hydraIngestTextDocument({
        collection: "col_a",
        source: { ...pricing, id: "a,b" },
      }),
    ).rejects.toThrow(/comma/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("hydraIngestTextDocumentBatch", () => {
  it("sends one file per item with positional metadata and positional results", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            results: [
              { filename: "Pricing.txt", status: "queued" },
              { id: "turn_2", status: "failed", error: "no readable text" },
            ],
          },
        },
        202,
      ),
    );

    const results = await hydraIngestTextDocumentBatch({
      collection: "col_a",
      sources: [
        pricing,
        { ...pricing, id: "bad,id" },
        { ...pricing, id: "turn_2", title: "a/b: c?" },
        { ...pricing, id: "turn_3", title: "///" },
      ],
    });

    expect(results).toEqual([
      { id: "ksurl_1", status: "queued" },
      {
        id: "bad,id",
        status: "failed",
        error: "Memory ids can't contain a comma",
      },
      { id: "turn_2", status: "failed", error: "no readable text" },
      { id: "turn_3", status: "failed", error: HYDRA_NO_RESULT_ERROR },
    ]);
    const form = lastCall().init.body as FormData;
    expect(form.getAll("documents").map((f) => formFile(f).name)).toEqual([
      "Pricing.txt",
      "a b c.txt",
      "turn_3.txt",
    ]);
    const metadata = z
      .array(z.object({ id: z.string() }))
      .parse(JSON.parse(formText(form.get("document_metadata"))));
    expect(metadata.map((m) => m.id)).toEqual(["ksurl_1", "turn_2", "turn_3"]);
  });

  it("sends nothing for an empty batch", async () => {
    expect(
      await hydraIngestTextDocumentBatch({ collection: "col_a", sources: [] }),
    ).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("stripHydraDocumentHeader", () => {
  it("undoes exactly what hydraDocumentText adds", () => {
    for (const doc of [pricing, { ...pricing, url: undefined }]) {
      expect(stripHydraDocumentHeader(hydraDocumentText(doc))).toBe(doc.text);
    }
    expect(stripHydraDocumentHeader("Title: mine\nbody")).toBe(
      "Title: mine\nbody",
    );
  });
});

describe("hydraDocumentMetadata", () => {
  it("keeps the caller's tags and stays under the 1 KiB cap", () => {
    const people = "p".repeat(900);
    const tags = hydraDocumentMetadata({
      ...pricing,
      title: "t".repeat(400),
      additionalMetadata: { entity: "turn", people },
    });
    expect(tags.entity).toBe("turn");
    expect(tags.people).toBe(people);
    expect(tags.doc_type).toBe("webpage");
    expect(tags.title).toBeUndefined();
    expect(
      new TextEncoder().encode(JSON.stringify(tags)).length,
    ).toBeLessThanOrEqual(HYDRA_ADDITIONAL_METADATA_MAX_BYTES);
  });

  it("never overrides a tag the caller set", () => {
    expect(
      hydraDocumentMetadata({
        ...pricing,
        additionalMetadata: { title: "Mine" },
      }).title,
    ).toBe("Mine");
  });
});

describe("hydraIngestAppKnowledgeBatch", () => {
  it("sends app sources in the documented shape: kind, provider, external_id, fields", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { results: [{ id: "asrc_1", status: "queued" }] } },
        202,
      ),
    );

    const results = await hydraIngestAppKnowledgeBatch({
      collection: "col_a",
      items: [
        {
          id: "asrc_1",
          provider: "slack",
          externalId: "C1:1700000000.000100",
          title: "#general thread",
          url: "https://slack.example/t",
          timestamp: "2026-09-28T00:00:00.000Z",
          fields: {
            kind: "message",
            body: "ana@x.com: hello",
            created_at: "2026-09-28T00:00:00.000Z",
          },
          additionalMetadata: { source: "slack_channel_history" },
        },
      ],
    });

    expect(results).toEqual([{ id: "asrc_1", status: "queued" }]);
    const form = lastCall().init.body as FormData;
    expect(form.get("documents")).toBeNull();
    expect(JSON.parse(formText(form.get("app_knowledge")))).toEqual([
      {
        id: "asrc_1",
        database: "db_test",
        collection: "col_a",
        kind: "message",
        provider: "slack",
        external_id: "C1:1700000000.000100",
        title: "#general thread",
        url: "https://slack.example/t",
        timestamp: "2026-09-28T00:00:00.000Z",
        fields: {
          kind: "message",
          body: "ana@x.com: hello",
          created_at: "2026-09-28T00:00:00.000Z",
        },
        additional_metadata: { source: "slack_channel_history" },
      },
    ]);
  });
});

describe("hydraQuery on text documents", () => {
  it("reads a document's type and title from its tags, not the file", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          chunks: [
            {
              id: "turn_1",
              chunk_content:
                "Title: Chat about pricing?\nType: conversation_turn\nDate: 2026-09-28T00:00:00.000Z\n\nhello",
              source_type: "file",
              source_title: "Chat about pricing.txt",
              additional_metadata: {
                entity: "turn",
                doc_type: "conversation_turn",
                title: "Chat about pricing?",
              },
            },
            {
              id: "turn_2",
              chunk_content: "hi",
              source_type: "file",
              source_title: "Second.txt",
              additional_metadata: { doc_type: "conversation_turn" },
            },
            {
              id: "ks_1",
              chunk_content: "pdf",
              source_type: "pdf",
              source_title: "notes.txt",
            },
          ],
        },
      }),
    );
    const { hits } = await hydraQuery({ query: "pricing", type: "knowledge" });
    expect(hits[0]!.content).toBe("hello");
    expect(hits.map((h) => [h.title, h.sourceType])).toEqual([
      ["Chat about pricing?", "conversation_turn"],
      ["Second", "conversation_turn"],
      ["notes.txt", "pdf"],
    ]);
  });
});

describe("hydraKnowledgeStatus", () => {
  it("reads the indexing status for one id", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          statuses: [
            {
              id: "ks_1",
              indexing_status: "failed",
              error_message: "corrupt pdf",
            },
          ],
        },
      }),
    );
    await expect(
      hydraKnowledgeStatus({ collection: "col_a", id: "ks_1" }),
    ).resolves.toEqual({ status: "failed", found: true, error: "corrupt pdf" });
    const { url } = lastCall();
    expect(url.pathname).toBe("/context/status");
    expect(url.searchParams.get("ids")).toBe("ks_1");
  });

  it("treats an unknown state as still queued", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: { statuses: [{ id: "ks_1", indexing_status: "weird" }] },
      }),
    );
    await expect(
      hydraKnowledgeStatus({ collection: "col_a", id: "ks_1" }),
    ).resolves.toEqual({ status: "queued", found: true });
  });
});

describe("hydraDeleteKnowledge", () => {
  it("deletes by id with a JSON body", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { deleted_count: 1 } }),
    );
    await expect(
      hydraDeleteKnowledge({ collection: "col_a", ids: ["ks_1"] }),
    ).resolves.toBe(1);
    const { url, init } = lastCall();
    expect(init.method).toBe("DELETE");
    expect(url.pathname).toBe("/context");
    expect(JSON.parse(bodyText(init.body))).toEqual({
      database: "db_test",
      collection: "col_a",
      ids: ["ks_1"],
      type: "knowledge",
    });
  });

  it("surfaces a 404 as a HydraError carrying the status", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "not found" } }, 404),
    );
    const err = await hydraDeleteKnowledge({
      collection: "c",
      ids: ["x"],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HydraError);
    expect((err as HydraError).status).toBe(404);
  });
});

describe("hydraKnowledgeDownloadUrl", () => {
  it("returns the presigned url", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { presigned_url: "https://files.example/abc" } }),
    );
    await expect(
      hydraKnowledgeDownloadUrl({ collection: "col_a", id: "ks_1" }),
    ).resolves.toBe("https://files.example/abc");
    expect(lastCall().url.searchParams.get("expiry_seconds")).toBe("600");
  });

  it("returns null when no original was kept", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { presigned_url: "" } }),
    );
    await expect(
      hydraKnowledgeDownloadUrl({ collection: "col_a", id: "ks_1" }),
    ).resolves.toBeNull();
  });
});

describe("memory bucket tags", () => {
  it("filters a query by our bucket tag and reads it back on hits", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          chunks: [
            {
              id: "mem_1",
              chunk_content: "Deal closes Friday",
              additional_metadata: { bucket: "sales", author: "x" },
            },
          ],
        },
      }),
    );
    const { hits } = await hydraQuery({
      query: "deal",
      type: "memory",
      additionalMetadataFilter: { bucket: "sales" },
    });
    expect(JSON.parse(bodyText(lastCall().init.body))).toMatchObject({
      metadata_filters: { additional_metadata: { bucket: "sales" } },
    });
    expect(hits[0]).toMatchObject({ sourceId: "mem_1", bucket: "sales" });
  });

  it("tags ingested summaries when asked", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { results: [{ id: "a" }] } }),
    );
    await hydraIngestMemories({
      texts: ["summary"],
      infer: true,
      additionalMetadata: { bucket: "general" },
    });
    const form = lastCall().init.body as FormData;
    expect(JSON.parse(formText(form.get("memories")))).toEqual([
      {
        text: "summary",
        infer: true,
        additional_metadata: { bucket: "general" },
      },
    ]);
  });
});

describe("hydraSaveMemories", () => {
  it("writes verbatim, titled, bucket-tagged items with stable ids", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            results: [{ id: "mem_1" }, { id: "mem_2", error: "too long" }],
          },
        },
        202,
      ),
    );
    const long = "x".repeat(250);
    const result = await hydraSaveMemories({
      collection: "col_a",
      items: [
        { id: "mem_1", text: "Likes green", bucket: "personal" },
        { id: "mem_2", text: long, bucket: "general" },
      ],
    });

    expect(result).toEqual({
      ids: ["mem_1"],
      errors: ["too long"],
      unacknowledged: 0,
    });
    const form = lastCall().init.body as FormData;
    expect(formText(form.get("type"))).toBe("memory");
    expect(formText(form.get("upsert"))).toBe("true");
    const items = JSON.parse(formText(form.get("memories"))) as Array<{
      id: string;
      title: string;
      text: string;
      infer: boolean;
      additional_metadata: { bucket: string };
    }>;
    expect(items[0]).toEqual({
      id: "mem_1",
      title: "Likes green",
      text: "Likes green",
      infer: false,
      additional_metadata: { bucket: "personal" },
    });
    // The list endpoint returns titles, so the title is the text, capped.
    expect(items[1]!.title).toHaveLength(200);
    expect(items[1]!.text).toHaveLength(250);
  });

  it("hydraSaveMemory throws a per-item rejection", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { results: [{ error: "quota exceeded" }] } }, 202),
    );
    await expect(
      hydraSaveMemory({
        collection: "c",
        id: "mem_1",
        text: "x",
        bucket: "general",
      }),
    ).rejects.toThrow("quota exceeded");
  });
});

describe("hydraListMemories", () => {
  it("lists a page of memories with their bucket", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          user_memories: [
            {
              memory_id: "mem_1",
              title: "Likes green",
              timestamp: "2026-09-28T00:00:00Z",
              additional_metadata: { bucket: "personal" },
            },
            { memory_id: "mem_2", description: "Untitled legacy copy" },
            { title: "no id - skipped" },
          ],
          total: 3,
          pagination: { has_next: true },
        },
      }),
    );
    const result = await hydraListMemories({
      collection: "col_a",
      page: 2,
      pageSize: 500,
    });

    expect(result).toEqual({
      items: [
        {
          id: "mem_1",
          text: "Likes green",
          bucket: "personal",
          timestamp: "2026-09-28T00:00:00Z",
          metadata: { bucket: "personal" },
        },
        {
          id: "mem_2",
          text: "Untitled legacy copy",
          bucket: undefined,
          timestamp: undefined,
        },
      ],
      hasNext: true,
      total: 3,
    });
    expect(JSON.parse(bodyText(lastCall().init.body))).toEqual({
      database: "db_test",
      collection: "col_a",
      type: "memory",
      page: 2,
      // Clamped to HydraDB's page-size ceiling.
      page_size: 100,
    });
  });

  it("filters by bucket when asked", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { user_memories: [] } }),
    );
    await hydraListMemories({
      collection: "c",
      page: 1,
      pageSize: 10,
      bucket: "sales",
    });
    expect(JSON.parse(bodyText(lastCall().init.body))).toMatchObject({
      filters: { additional_metadata: { bucket: "sales" } },
    });
  });
});

describe("hydraDeleteMemories", () => {
  it("deletes memories by id", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { deleted_count: 2 } }),
    );
    await expect(
      hydraDeleteMemories({ collection: "c", ids: ["mem_1", "mem_2"] }),
    ).resolves.toBe(2);
    expect(JSON.parse(bodyText(lastCall().init.body))).toMatchObject({
      ids: ["mem_1", "mem_2"],
      type: "memory",
    });
  });
});

describe("review fixes: status, strict delete, inspect", () => {
  it("maps errored to failed, falling back to the error code for the message", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          statuses: [
            {
              id: "ks_1",
              indexing_status: "errored",
              error_message: "",
              error_code: "PARSE_ERROR",
            },
          ],
        },
      }),
    );
    await expect(
      hydraKnowledgeStatus({ collection: "c", id: "ks_1" }),
    ).resolves.toEqual({ status: "failed", found: true, error: "PARSE_ERROR" });
  });

  it("treats graph_creation as searchable (completed)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: { statuses: [{ id: "ks_1", indexing_status: "graph_creation" }] },
      }),
    );
    await expect(
      hydraKnowledgeStatus({ collection: "c", id: "ks_1" }),
    ).resolves.toEqual({ status: "completed", found: true });
  });

  it("reports when HydraDB has no record of the id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { statuses: [] } }));
    await expect(
      hydraKnowledgeStatus({ collection: "c", id: "ks_1" }),
    ).resolves.toEqual({ status: "queued", found: false });
  });

  it("deletes in strict mode so a no-op delete can't pass as success", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { deleted_count: 1 } }),
    );
    await hydraDeleteKnowledge({ collection: "c", ids: ["ks_1"] });
    expect(lastCall().headers.get("X-HydraDB-Delete-Status")).toBe("strict");
  });

  it("surfaces a still-indexing 409 from strict delete", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "Source is still indexing" } }, 409),
    );
    const err = await hydraDeleteMemories({
      collection: "c",
      ids: ["m"],
    }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(HydraError);
    expect((err as HydraError).status).toBe(409);
  });

  it("asks inspect for the download link, not the file content", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { presigned_url: "https://files.example/a" } }),
    );
    await hydraKnowledgeDownloadUrl({ collection: "c", id: "ks_1" });
    expect(lastCall().url.searchParams.get("mode")).toBe("url");
  });

  it("reads FILE_NOT_FOUND as 'not in HydraDB yet', not as a failure", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          statuses: [
            {
              id: "ks_1",
              indexing_status: "errored",
              error_code: "FILE_NOT_FOUND",
            },
          ],
        },
      }),
    );
    await expect(
      hydraKnowledgeStatus({ collection: "c", id: "ks_1" }),
    ).resolves.toEqual({ status: "queued", found: false });
  });

  it("counts memories HydraDB never acknowledged", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { results: [{ id: "mem_1" }] } }, 202),
    );
    const result = await hydraSaveMemories({
      collection: "c",
      items: [
        { id: "mem_1", text: "a", bucket: "general" },
        { id: "mem_2", text: "b", bucket: "general" },
      ],
    });
    expect(result).toEqual({ ids: ["mem_1"], errors: [], unacknowledged: 1 });
  });

  it("deletes a whole collection, treating a missing one as done", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: {} }));
    await expect(hydraDeleteCollection("col_a")).resolves.toBe(true);
    const { url, init } = lastCall();
    expect(init.method).toBe("DELETE");
    expect(url.pathname).toBe("/databases/collections");
    expect(url.searchParams.get("collection")).toBe("col_a");
    expect(url.searchParams.get("database")).toBe("db_test");

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "nope" } }, 404),
    );
    await expect(hydraDeleteCollection("col_b")).resolves.toBe(false);
  });
});

describe("a person's own key", () => {
  const auth = { apiKey: "hk_own", database: "db_own" };
  const calls: Record<string, () => Promise<object | number | boolean>> = {
    query: () => hydraQuery({ auth, collection: "c", query: "q" }),
    "save memories": () =>
      hydraSaveMemories({
        auth,
        collection: "c",
        items: [{ id: "m", text: "a", bucket: "general" }],
      }),
    "save documents": () =>
      hydraIngestTextDocumentBatch({
        auth,
        collection: "c",
        sources: [
          { id: "d", title: "D", type: "file", text: "a", timestamp: "2026" },
        ],
      }),
    "delete memories": () =>
      hydraDeleteMemories({ auth, collection: "c", ids: ["m"] }),
    "delete documents": () =>
      hydraDeleteKnowledge({ auth, collection: "c", ids: ["d"] }),
    "delete the collection": () => hydraDeleteCollection("c", { auth }),
  };

  it.each(Object.keys(calls))("is the only one used to %s", async (name) => {
    // Also on a site that has none for everybody.
    mockEnv.env.HYDRADB_API_KEY = "";
    mockEnv.env.HYDRADB_DATABASE = "";
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: {} }));
    await calls[name]!();
    const { url, init, headers } = lastCall();
    expect(headers.get("Authorization")).toBe("Bearer hk_own");
    const { body } = init;
    const database =
      body instanceof FormData
        ? body.get("database")
        : typeof body === "string"
          ? z.object({ database: z.string() }).parse(JSON.parse(body)).database
          : url.searchParams.get("database");
    expect(database).toBe("db_own");
  });

  it("isn't in the error when HydraDB repeats it", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "Unknown key hk_own" } }, 401),
    );
    await expect(calls.query!()).rejects.toThrow("Unknown key …");
  });
});
