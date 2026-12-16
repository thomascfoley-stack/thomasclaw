import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  readAgentProfiles: vi.fn(),
  hydra: { on: true },
}));

vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findMany: mocks.findMany } },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => mocks.hydra.on,
}));
vi.mock("../agent-profile-service", () => ({
  readAgentProfiles: mocks.readAgentProfiles,
}));
vi.mock("../agent-exchange", () => ({ recordAgentExchange: vi.fn() }));

import { createListAgentsTool, listAgentsWithProfiles } from "./list-agents";

const self = { conversationId: "self", name: "Chief of staff" };
const row = (id: string, title: string, isAgent = true) => ({
  id,
  title,
  isAgent,
  agentRole: isAgent ? `${title} lead` : null,
  agentInstructions: isAgent ? ` Look after ${title.toLowerCase()}. ` : null,
  personalityId: null,
  memoryBucket: title.toLowerCase(),
  lastMessageAt: new Date("2026-11-10T10:00:00Z"),
  activeRunStartedAt: null,
});
const agents = [row("c1", "Finance"), row("c2", "Legal"), row("c3", "Notes", false)];
const profiles = new Map([
  ["c1", { text: "Finance owns invoices.", relevance: 0.4 }],
  ["c2", { text: "Legal reviews contracts.", relevance: 0.9 }],
]);

function list(topic?: string) {
  const tool = createListAgentsTool("inst_1", self);
  if (!tool.execute) throw new Error("list_agents has no execute");
  return tool.execute({ topic }, { toolCallId: "t", messages: [] });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.findMany.mockResolvedValue(agents);
  mocks.readAgentProfiles.mockResolvedValue(profiles);
});

describe("listAgentsWithProfiles", () => {
  it("puts each agent's profile next to its name", () => {
    expect(listAgentsWithProfiles(agents, profiles, false)).toMatchObject([
      { id: "c1", name: "Finance", role: "Finance lead", profile: "Finance owns invoices.", namedAgent: true },
      { id: "c2", profile: "Legal reviews contracts." },
      { id: "c3", name: "Notes", profile: null, namedAgent: false },
    ]);
  });

  it("says what its instructions say while it has no profile", () => {
    expect(
      listAgentsWithProfiles(agents, new Map(), false).map((a) => a.profile),
    ).toEqual(["Look after finance.", "Look after legal.", null]);
  });

  it("leads with the best fit when a topic was given, the rest in order", () => {
    expect(
      listAgentsWithProfiles(agents, profiles, true).map((agent) => agent.id),
    ).toEqual(["c2", "c1", "c3"]);
  });
});

describe("list_agents", () => {
  it.each([true, false])("offers a topic if it ranks them: %s", (on) => {
    mocks.hydra.on = on;
    const { description, inputSchema } = createListAgentsTool("inst_1", self);
    mocks.hydra.on = true;
    expect(description?.includes("topic")).toBe(on);
    expect(JSON.stringify(inputSchema).includes('"topic"')).toBe(on);
  });

  it("returns profiles read from this account, ranked by the topic", async () => {
    const result = await list("a contract to review");
    expect(mocks.readAgentProfiles).toHaveBeenCalledWith(
      "inst_1",
      "a contract to review",
    );
    expect(mocks.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", id: { not: "self" } },
    });
    expect(result).toMatchObject({
      agents: [{ id: "c2" }, { id: "c1" }, { id: "c3" }],
    });
    expect(result).not.toHaveProperty("profilesUnavailable");
  });

  it("still lists the agents when HydraDB doesn't answer, and says so", async () => {
    mocks.readAgentProfiles.mockRejectedValue(new Error("HydraDB down"));
    const result = await list();
    expect(result).toMatchObject({
      profilesUnavailable: true,
      agents: [
        { id: "c1", profile: "Look after finance." },
        { id: "c2", profile: "Look after legal." },
        { id: "c3", profile: null },
      ],
    });
  });
});
