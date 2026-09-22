import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  hydraCollectionFor,
  hydraIngestMemories,
  hydraQuery,
  hydraRelations,
  isHydraConfigured,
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
    await expect(hydraQuery({ query: "x" })).rejects.toThrow(/not configured/);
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
