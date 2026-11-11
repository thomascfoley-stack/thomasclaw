import { beforeEach, describe, expect, it, vi } from "vitest";

type QueryArgs = {
  query: string;
  type?: string;
  collection?: string;
  maxResults?: number;
  additionalMetadataFilter?: Record<string, string>;
};
type Hit = {
  content: string;
  title?: string;
  sourceId?: string;
  relevance?: number;
  metadata?: { origin?: string };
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
    query: vi.fn<(args: QueryArgs) => Promise<{ hits: Hit[] }>>(),
    conversationFindMany: vi.fn(),
  };
});

vi.mock("~/server/clients/hydradb", () => ({
  HydraError: hydra.HydraError,
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraQuery: hydra.query,
  hydraIngestAppKnowledge: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findMany: hydra.conversationFindMany } },
}));
vi.mock("./tools/hydra-memory", () => ({
  MAX_MEMORY_CHARS: 8000,
  storeMemory: vi.fn(),
}));

import {
  pickSharedRecall,
  recallFromOtherAgents,
  roomNameFromDecision,
  withoutRecalled,
} from "./shared-recall";

const scoutAnswer: Hit = {
  content: "Scout answered: Dana owns Acme since March.",
  title: "Scout answered Atlas (2026-11-10 14:02 UTC)",
  sourceId: "agx_cscout_1",
  relevance: 0.9,
};
const ownAnswer: Hit = {
  content: "Atlas answered: the contract renews in May.",
  title: "Atlas answered Scout (2026-11-09 10:00 UTC)",
  sourceId: "agx_catlas_2",
  relevance: 0.95,
};
const decision: Hit = {
  content:
    'Decision in the room "Launch" on 2026-11-10, with Scout: ship Friday.',
  sourceId: "roomdec_croom_m1",
  relevance: 0.8,
  metadata: { origin: "room_decision" },
};
const names = new Map([
  ["cscout", "Scout"],
  ["catlas", "Atlas"],
]);

function pick(over: Partial<Parameters<typeof pickSharedRecall>[0]> = {}) {
  return pickSharedRecall({
    exchanges: [scoutAnswer, ownAnswer],
    decisions: [decision],
    selfConversationId: "catlas",
    agentNames: names,
    alreadyRecalled: [],
    ...over,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  hydra.configured = true;
  hydra.conversationFindMany.mockResolvedValue([
    { id: "cscout", title: "Scout" },
  ]);
});

describe("pickSharedRecall", () => {
  it("labels each conclusion with the agent or room it came from", () => {
    expect(pick()).toEqual([
      { kind: "agent", from: "Scout", text: scoutAnswer.content },
      { kind: "room", from: "Launch", text: decision.content },
    ]);
  });

  it("leaves out this agent's own answers", () => {
    expect(pick().some((hit) => hit.from === "Atlas")).toBe(false);
    expect(
      pick({ selfConversationId: "cscout" }).map((hit) => hit.from),
    ).toEqual(["Atlas", "Launch"]);
  });

  it("only takes documents written as agent exchanges or room decisions", () => {
    const privateMemory: Hit = {
      content: "Scout's private note about pricing.",
      sourceId: "mem_123",
      relevance: 0.99,
    };
    const turn: Hit = {
      content: "A whole chat turn.",
      sourceId: "turn_m9",
      relevance: 0.99,
    };
    expect(
      pick({ exchanges: [turn, privateMemory], decisions: [privateMemory] }),
    ).toEqual([]);
  });

  it("uses the agent's current name", () => {
    expect(
      pick({ agentNames: new Map([["cscout", "Scout v2"]]) })[0],
    ).toMatchObject({ from: "Scout v2" });
  });

  it("quotes nothing from an agent that is deleted or not this account's", () => {
    // Deleted agents are missing from the names the caller looked up.
    expect(pick({ agentNames: new Map(), decisions: [] })).toEqual([]);
    expect(
      pick({ agentNames: new Map([["catlas", "Atlas"]]) }).map(
        (hit) => hit.kind,
      ),
    ).toEqual(["room"]);
  });

  it("drops what recall already said, weak hits and anything past the limit", () => {
    expect(
      pick({ alreadyRecalled: [decision.content.toUpperCase()] }).map(
        (hit) => hit.kind,
      ),
    ).toEqual(["agent"]);

    const weak = {
      ...scoutAnswer,
      sourceId: "agx_cscout_9",
      relevance: 0.2,
      content: "weak",
    };
    expect(
      pick({ exchanges: [scoutAnswer, weak], decisions: [] }).map(
        (hit) => hit.text,
      ),
    ).toEqual([scoutAnswer.content]);

    expect(pick({ limit: 1 })).toHaveLength(1);
  });

  it("bounds each line", () => {
    const long = { ...scoutAnswer, content: "w".repeat(5000) };
    expect(pick({ exchanges: [long], decisions: [] })[0]?.text.length).toBe(
      700,
    );
  });
});

describe("labels read from the documents", () => {
  it("reads the room out of a decision", () => {
    expect(roomNameFromDecision(decision.content)).toBe("Launch");
    expect(roomNameFromDecision("A plain memory")).toBeNull();
  });
});

describe("withoutRecalled", () => {
  it("drops a room decision memory recall already injected, clipped or not", () => {
    const memory = `Decision in the room "Launch": ${"d".repeat(2000)}`;
    const hits = [
      {
        kind: "room" as const,
        from: "Launch",
        text: `${memory.slice(0, 699)}…`,
      },
      { kind: "agent" as const, from: "Scout", text: "Dana owns Acme." },
    ];
    expect(withoutRecalled(hits, [memory])).toEqual([hits[1]]);
    expect(withoutRecalled(hits, [])).toEqual(hits);
  });
});

describe("recallFromOtherAgents", () => {
  const recall = (query = "Who owns Acme?") =>
    recallFromOtherAgents({
      instanceId: "inst_1",
      selfConversationId: "catlas",
      query,
    });

  it("reads only the shared records, in this account's collection", async () => {
    hydra.query.mockImplementation(async (args) => ({
      hits: args.type === "knowledge" ? [scoutAnswer, ownAnswer] : [decision],
    }));

    await expect(recall()).resolves.toEqual([
      { kind: "agent", from: "Scout", text: scoutAnswer.content },
      { kind: "room", from: "Launch", text: decision.content },
    ]);

    const calls = hydra.query.mock.calls.map(([args]) => args);
    expect(calls).toHaveLength(2);
    expect(calls.every((args) => args.collection === "col_inst_1")).toBe(true);
    expect(calls.find((args) => args.type === "knowledge")).toMatchObject({
      additionalMetadataFilter: { entity: "agent_exchange" },
    });
    // Room decisions only: never an unfiltered sweep of memory buckets.
    expect(calls.find((args) => args.type === "memory")).toMatchObject({
      additionalMetadataFilter: { origin: "room_decision" },
    });
  });

  it("names agents only from this account's chats", async () => {
    hydra.query.mockImplementation(async (args) => ({
      hits: args.type === "knowledge" ? [scoutAnswer] : [],
    }));
    await recall();
    expect(hydra.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", id: { in: ["cscout"] }, deletedAt: null },
    });
  });

  it("drops a deleted agent's answers from recall", async () => {
    hydra.query.mockImplementation(async (args) => ({
      hits: args.type === "knowledge" ? [scoutAnswer] : [decision],
    }));
    // The lookup returns live chats only: Scout was deleted.
    hydra.conversationFindMany.mockResolvedValue([]);
    await expect(recall()).resolves.toEqual([
      { kind: "room", from: "Launch", text: decision.content },
    ]);
  });

  it("falls back to an unfiltered query when HydraDB refuses the filter, still narrowed by id", async () => {
    hydra.query.mockImplementation(async (args) => {
      if (args.additionalMetadataFilter) {
        throw new hydra.HydraError("bad filter", 400);
      }
      return {
        hits:
          args.type === "knowledge"
            ? [
                scoutAnswer,
                { content: "a chat turn", sourceId: "turn_m9", relevance: 1 },
              ]
            : [
                {
                  content: "a private memory",
                  sourceId: "mem_1",
                  relevance: 1,
                },
              ],
      };
    });

    await expect(recall()).resolves.toEqual([
      { kind: "agent", from: "Scout", text: scoutAnswer.content },
    ]);
  });

  it("uses what came back when one of the two queries fails", async () => {
    hydra.query.mockImplementation(async (args) => {
      if (args.type === "knowledge") throw new Error("timeout");
      return { hits: [decision] };
    });
    await expect(recall()).resolves.toEqual([
      { kind: "room", from: "Launch", text: decision.content },
    ]);
  });

  it("never breaks a turn: failures come back as nothing recalled", async () => {
    hydra.query.mockRejectedValue(new Error("HydraDB down"));
    await expect(recall()).resolves.toEqual([]);

    hydra.query.mockResolvedValue({ hits: [scoutAnswer] });
    hydra.conversationFindMany.mockRejectedValue(new Error("db down"));
    await expect(recall()).resolves.toEqual([]);
  });

  it("asks nothing without HydraDB or without a query", async () => {
    await expect(recall("   ")).resolves.toEqual([]);
    hydra.configured = false;
    await expect(recall()).resolves.toEqual([]);
    expect(hydra.query).not.toHaveBeenCalled();
  });
});
