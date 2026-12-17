import { beforeEach, describe, expect, it, vi } from "vitest";

type QueryArgs = {
  query: string;
  additionalMetadataFilter?: Record<string, string>;
  collection?: string;
};

const mocks = vi.hoisted(() => {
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
    after: vi.fn(),
    generateText: vi.fn(),
    resolveAgentModel: vi.fn(),
    searchMemories: vi.fn(),
    ingest: vi.fn(),
    query: vi.fn<(args: QueryArgs) => Promise<{ hits: object[] }>>(),
    deleteKnowledge: vi.fn(),
    conversationFindFirst: vi.fn(),
    profileFindUnique: vi.fn(),
    profileUpdateMany: vi.fn(),
    profileCreate: vi.fn(),
    profileDeleteMany: vi.fn(),
    messageFindMany: vi.fn(),
    cronFindMany: vi.fn(),
    readSpaceSinceAsked: vi.fn(),
  };
});

vi.mock("ai", () => ({ generateText: mocks.generateText }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/server/clients/hydradb", () => ({
  HydraError: mocks.HydraError,
  isHydraConfigured: () => mocks.configured,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestTextDocument: mocks.ingest,
  hydraQuery: mocks.query,
  hydraDeleteKnowledge: mocks.deleteKnowledge,
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    conversation: { findFirst: mocks.conversationFindFirst },
    agentProfile: {
      findUnique: mocks.profileFindUnique,
      updateMany: mocks.profileUpdateMany,
      create: mocks.profileCreate,
      deleteMany: mocks.profileDeleteMany,
    },
    message: { findMany: mocks.messageFindMany },
    cronJob: { findMany: mocks.cronFindMany },
  },
}));
vi.mock("./space-read-since", () => ({
  readSpaceSinceAsked: mocks.readSpaceSinceAsked,
}));
vi.mock("./resolve-model", () => ({
  resolveAgentModel: mocks.resolveAgentModel,
}));
vi.mock("./tools/hydra-memory", () => ({
  searchMemories: mocks.searchMemories,
}));

import { PROFILE_REFRESH_MS, profileInputsHash } from "./agent-profile";
import {
  forgetAgentProfile,
  readAgentProfiles,
  refreshAgentProfile,
} from "./agent-profile-service";

const now = new Date("2026-11-10T12:00:00Z");
const conversation = {
  title: "Finance",
  agentRole: "Bookkeeper",
  agentInstructions: "Own invoices.",
  personalityId: null,
  memoryBucket: "finance",
  instance: {
    activePersonalityId: null,
    activeMemoryBucket: "general",
    anthropicModel: "openai/gpt-5.5",
  },
};
const hash = profileInputsHash({
  name: "Finance",
  role: "Bookkeeper",
  instructions: "Own invoices.",
  bucket: "finance",
});
const refresh = () =>
  refreshAgentProfile({ instanceId: "inst_1", conversationId: "c1", now });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.configured = true;
  mocks.conversationFindFirst.mockResolvedValue(conversation);
  mocks.profileFindUnique.mockResolvedValue(null);
  mocks.profileCreate.mockResolvedValue({ id: "p1" });
  mocks.profileUpdateMany.mockResolvedValue({ count: 1 });
  mocks.profileDeleteMany.mockResolvedValue({ count: 1 });
  mocks.searchMemories.mockResolvedValue([
    { content: "Acme pays net 30.", bucket: "finance" },
  ]);
  mocks.messageFindMany.mockResolvedValue([
    { content: [{ type: "text", text: "Chased the Acme invoice." }] },
  ]);
  mocks.readSpaceSinceAsked.mockResolvedValue(false);
  mocks.cronFindMany.mockResolvedValue([{ prompt: "List overdue invoices." }]);
  mocks.resolveAgentModel.mockResolvedValue({});
  mocks.generateText.mockResolvedValue({
    text: "Finance owns invoices and knows Acme pays net 30.",
  });
  mocks.ingest.mockResolvedValue({ id: "agentprofile_c1", status: "queued" });
});

describe("refreshAgentProfile", () => {
  it("only profiles a live named agent of this account", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(refresh()).resolves.toBe("skipped");
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: "c1",
        instanceId: "inst_1",
        kind: "chat",
        isAgent: true,
        deletedAt: null,
      },
    });
    expect(mocks.ingest).not.toHaveBeenCalled();
  });

  it("writes the profile from the instructions, the agent's own bucket and its recent work", async () => {
    await expect(refresh()).resolves.toBe("refreshed");

    // Its own bucket only: General and other agents' buckets stay out.
    expect(mocks.searchMemories.mock.calls[0]?.[0]).toMatchObject({
      instanceId: "inst_1",
      buckets: ["finance"],
    });
    const prompt = (mocks.generateText.mock.calls[0]?.[0] as { prompt: string })
      .prompt;
    expect(prompt).toContain("Own invoices.");
    expect(prompt).toContain("Acme pays net 30.");
    expect(prompt).toContain("Chased the Acme invoice.");
    expect(prompt).toContain("List overdue invoices.");
  });

  it("leaves out its recent work while that waits for the user's word on a space", async () => {
    mocks.readSpaceSinceAsked.mockResolvedValue(true);
    await expect(refresh()).resolves.toBe("refreshed");
    const prompt = JSON.stringify(mocks.generateText.mock.calls);
    expect(prompt).toContain("Own invoices.");
    expect(prompt).not.toContain("Chased the Acme invoice.");
  });

  it("stores the text in HydraDB under the agent's stable id, and only bookkeeping in Neon", async () => {
    await refresh();

    const stored = mocks.ingest.mock.calls[0]?.[0] as {
      collection: string;
      source: { id: string; text: string };
    };
    expect(stored.collection).toBe("col_inst_1");
    expect(stored.source.id).toBe("agentprofile_c1");
    expect(stored.source.text).toContain(
      "Finance owns invoices and knows Acme pays net 30.",
    );
    expect(mocks.profileCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "c1",
        inputsHash: hash,
        refreshedAt: now,
      },
    });
    const row = (mocks.profileCreate.mock.calls[0]?.[0] as { data: object })
      .data;
    expect(Object.keys(row).sort()).toEqual([
      "conversationId",
      "inputsHash",
      "instanceId",
      "refreshedAt",
    ]);
  });

  it("leaves a profile alone that is under a day old and unchanged", async () => {
    mocks.profileFindUnique.mockResolvedValue({
      inputsHash: hash,
      refreshedAt: new Date(now.getTime() - 60_000),
    });
    await expect(refresh()).resolves.toBe("fresh");
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.ingest).not.toHaveBeenCalled();
  });

  it("rewrites at once when the instructions changed, and daily after work", async () => {
    mocks.profileFindUnique.mockResolvedValue({
      inputsHash: "older-instructions",
      refreshedAt: new Date(now.getTime() - 60_000),
    });
    await expect(refresh()).resolves.toBe("refreshed");

    const dayOld = new Date(now.getTime() - PROFILE_REFRESH_MS);
    mocks.profileFindUnique.mockResolvedValue({
      inputsHash: hash,
      refreshedAt: dayOld,
    });
    await expect(refresh()).resolves.toBe("refreshed");
    expect(mocks.profileUpdateMany.mock.calls.at(-1)?.[0]).toMatchObject({
      where: { conversationId: "c1", refreshedAt: dayOld },
      data: { refreshedAt: now, inputsHash: hash },
    });
  });

  it("writes it once when two runs finish together", async () => {
    mocks.profileFindUnique.mockResolvedValue({
      inputsHash: "old",
      refreshedAt: new Date(0),
    });
    mocks.profileUpdateMany.mockResolvedValue({ count: 0 });
    await expect(refresh()).resolves.toBe("fresh");

    mocks.profileFindUnique.mockResolvedValue(null);
    mocks.profileCreate.mockRejectedValue(new Error("unique violation"));
    await expect(refresh()).resolves.toBe("fresh");
    expect(mocks.ingest).not.toHaveBeenCalled();
  });

  it("falls back to a plain profile without a model, or when the model fails", async () => {
    mocks.resolveAgentModel.mockRejectedValue(new Error("no key"));
    await expect(refresh()).resolves.toBe("refreshed");
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(
      (mocks.ingest.mock.calls[0]?.[0] as { source: { text: string } }).source
        .text,
    ).toContain("Finance, Bookkeeper. Own invoices.");

    mocks.resolveAgentModel.mockResolvedValue({});
    mocks.generateText.mockRejectedValue(new Error("rate limited"));
    await expect(refresh()).resolves.toBe("refreshed");
  });

  it("gives its claim back when HydraDB refuses the write, so the next run retries", async () => {
    mocks.ingest.mockRejectedValue(new Error("HydraDB down"));
    await expect(refresh()).resolves.toBe("failed");
    expect(mocks.profileDeleteMany.mock.calls[0]?.[0]).toMatchObject({
      where: { conversationId: "c1", refreshedAt: now },
    });

    const previous = { inputsHash: "old", refreshedAt: new Date(0) };
    mocks.profileFindUnique.mockResolvedValue(previous);
    await expect(refresh()).resolves.toBe("failed");
    expect(mocks.profileUpdateMany.mock.calls.at(-1)?.[0]).toMatchObject({
      where: { conversationId: "c1", refreshedAt: now },
      data: previous,
    });
  });

  it("never throws, and does nothing without HydraDB", async () => {
    mocks.conversationFindFirst.mockRejectedValue(new Error("db down"));
    await expect(refresh()).resolves.toBe("failed");
    mocks.configured = false;
    await expect(refresh()).resolves.toBe("skipped");
  });
});

describe("readAgentProfiles", () => {
  const hit = {
    content: "Finance owns invoices.",
    sourceId: "agentprofile_c1",
    relevance: 0.8,
  };

  it("reads profile documents from this account's collection, ranked by the topic", async () => {
    mocks.query.mockResolvedValue({ hits: [hit] });
    const profiles = await readAgentProfiles("inst_1", "an overdue invoice");
    expect(profiles.get("c1")).toEqual({
      text: "Finance owns invoices.",
      relevance: 0.8,
    });
    expect(mocks.query.mock.calls[0]?.[0]).toMatchObject({
      query: "an overdue invoice",
      collection: "col_inst_1",
      additionalMetadataFilter: { entity: "agent_profile" },
    });
  });

  it("falls back to an unfiltered read when HydraDB refuses the filter", async () => {
    mocks.query.mockImplementation(async (args) => {
      if (args.additionalMetadataFilter) {
        throw new mocks.HydraError("bad filter", 400);
      }
      return { hits: [hit, { content: "a turn", sourceId: "turn_m1" }] };
    });
    const profiles = await readAgentProfiles("inst_1");
    expect([...profiles.keys()]).toEqual(["c1"]);
  });

  it("lets a real failure through, and is empty without HydraDB", async () => {
    mocks.query.mockRejectedValue(new mocks.HydraError("down", 503));
    await expect(readAgentProfiles("inst_1")).rejects.toThrow("down");
    mocks.configured = false;
    await expect(readAgentProfiles("inst_1")).resolves.toEqual(new Map());
  });
});

describe("forgetAgentProfile", () => {
  it("deletes the agent's profile document and never throws", async () => {
    mocks.deleteKnowledge.mockResolvedValue(1);
    await forgetAgentProfile("inst_1", "c1");
    expect(mocks.deleteKnowledge).toHaveBeenCalledWith({
      collection: "col_inst_1",
      ids: ["agentprofile_c1"],
    });

    mocks.deleteKnowledge.mockRejectedValue(new mocks.HydraError("gone", 404));
    await expect(forgetAgentProfile("inst_1", "c1")).resolves.toBeUndefined();
    mocks.deleteKnowledge.mockRejectedValue(new Error("down"));
    await expect(forgetAgentProfile("inst_1", "c1")).resolves.toBeUndefined();
  });
});
