import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/qstash", () => ({ publishSelfPost: vi.fn() }));
vi.mock("~/server/clients/hydradb", () => ({
  HYDRA_NO_RESULT_ERROR: "no result",
  hydraCollectionFor: (id: string) => id,
  hydraIngestAppKnowledgeBatch: vi.fn(),
  hydraIngestAppKnowledge: vi.fn(),
  isHydraConfigured: () => true,
}));

import {
  decodeTurnCursor,
  encodeTurnCursor,
  turnPartsOf,
  userTextOf,
} from "./turn-backfill";

describe("turn backfill parsing", () => {
  it("round-trips the cursor and rejects junk", () => {
    const at = new Date("2026-09-01T10:00:00.123Z");
    expect(decodeTurnCursor(encodeTurnCursor(at, "msg_1"))).toEqual({
      at,
      id: "msg_1",
    });
    expect(decodeTurnCursor(null)).toBeNull();
    expect(decodeTurnCursor("nope")).toBeNull();
    expect(decodeTurnCursor("not-a-date|x")).toBeNull();
  });

  it("keeps text and tool parts of a stored reply", () => {
    expect(
      turnPartsOf([
        { type: "step-start" },
        {
          type: "dynamic-tool",
          toolName: "GMAIL_FETCH_EMAILS",
          input: { query: "from:ada" },
          output: { count: 2 },
        },
        { type: "text", text: "  " },
        { type: "text", text: "Two emails from Ada." },
      ]),
    ).toEqual([
      {
        type: "dynamic-tool",
        toolName: "GMAIL_FETCH_EMAILS",
        input: { query: "from:ada" },
        output: { count: 2 },
      },
      { type: "text", text: "Two emails from Ada." },
    ]);
    expect(turnPartsOf("legacy string")).toEqual([]);
  });

  it("reads user text stored as a string or as parts", () => {
    expect(userTextOf("hello")).toBe("hello");
    expect(
      userTextOf([
        { type: "text", text: "what did Ada say?" },
        { type: "file", url: "x" },
      ]),
    ).toBe("what did Ada say?");
  });
});
