import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Goes through the real hydraQuery parsing (only fetch is mocked), so the
// provenance tags a space document is written with have to survive the wire
// schema to label the hit.

vi.mock("~/env", () => ({
  env: {
    HYDRADB_API_KEY: "hk_test",
    HYDRADB_DATABASE: "db_test",
    HYDRADB_COLLECTION: "prod",
    HYDRADB_BASE_URL: undefined,
  },
}));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/company/access", () => ({ isCompanyMember: () => false }));

import { spaceMetadata } from "./documents";
import { searchSpace } from "./search";
import type { SpaceMembership } from "./access";

const membership: SpaceMembership = {
  space: {
    id: "space1",
    name: "GTM",
    ownerUserId: "thomas",
    smokeBreakEnabled: false,
    company: false,
  },
  userId: "thomas",
  role: "owner",
  emailIdeas: true,
};

const fetchMock =
  vi.fn<
    (input: string | URL | Request, init?: RequestInit) => Promise<Response>
  >();

function respondWithChunks(chunks: object[]): void {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ data: { chunks, sources: [] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchSpace", () => {
  it("labels a hit with who shared it and through which bot", async () => {
    respondWithChunks([
      {
        id: "space_line_1",
        chunk_content: "Gus: closed the Acme renewal",
        additional_metadata: {
          ownerName: "Ana",
          bot: "Gus",
          entity: "space_bot_line",
        },
      },
    ]);

    const hits = await searchSpace({ membership, query: "acme" });

    expect(hits).toHaveLength(1);
    expect(hits[0]?.from).toEqual({
      owner: "Ana",
      bot: "Gus",
      via: null,
      kind: "bot_line",
    });
  });

  it("keeps every tag spaceMetadata writes", async () => {
    respondWithChunks([
      {
        id: "space_share_1",
        chunk_content: "Pricing notes",
        additional_metadata: spaceMetadata(
          {
            spaceId: "space1",
            spaceName: "GTM",
            owner: { email: "ana@example.com", name: "Ana" },
            bot: { name: "Gus", via: "grok-bot" },
            at: new Date("2026-11-01T00:00:00Z"),
          },
          "share",
          "Pricing notes",
        ),
      },
    ]);

    const hits = await searchSpace({ membership, query: "pricing" });

    expect(hits[0]?.from).toEqual({
      owner: "Ana",
      bot: "Gus",
      via: "grok-bot",
      kind: "share",
    });
  });

  it("never falls back to the owner's email address", async () => {
    respondWithChunks([
      {
        id: "x",
        chunk_content: "Hello",
        additional_metadata: { owner: "ana@example.com" },
      },
    ]);
    const hits = await searchSpace({ membership, query: "hello" });
    expect(JSON.stringify(hits)).not.toContain("ana@");
  });

  it("falls back to a member when the chunk carries no tags", async () => {
    respondWithChunks([{ id: "x", chunk_content: "Untagged" }]);

    const hits = await searchSpace({ membership, query: "untagged" });

    expect(hits[0]?.from).toEqual({
      owner: "a member",
      bot: null,
      via: null,
      kind: "share",
    });
  });
});
