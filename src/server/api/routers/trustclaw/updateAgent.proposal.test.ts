import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  conversationUpdate: vi.fn(),
  proposalFindFirst: vi.fn(),
  proposalUpdate: vi.fn(),
  setAgentHeartbeat: vi.fn(),
  recordActivity: vi.fn(),
  clearProposalsFlag: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("./activity-memory", () => ({ recordActivity: mocks.recordActivity }));
vi.mock("./agent-heartbeat", () => ({
  setAgentHeartbeat: mocks.setAgentHeartbeat,
  syncHeartbeatFire: vi.fn(),
}));
vi.mock("~/server/agents/jobs", () => ({ ensureTeamJobs: vi.fn() }));
vi.mock("~/server/agents/review/proposal-flag", () => ({
  clearProposalsFlag: mocks.clearProposalsFlag,
}));
vi.mock("~/server/agents/standup/room", () => ({
  syncStandupRoomMembers: vi.fn(),
}));
vi.mock("~/server/clients/db", () => {
  const tx = {
    conversation: { update: mocks.conversationUpdate },
    agentInstructionProposal: {
      findFirst: mocks.proposalFindFirst,
      update: mocks.proposalUpdate,
    },
  };
  return {
    db: {
      composioClawInstance: { findUnique: mocks.instanceFindUnique },
      conversation: { findFirst: mocks.conversationFindFirst },
      $transaction: (fn: (client: typeof tx) => Promise<object>) => fn(tx),
    },
  };
});

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { updateAgent } from "./updateAgent";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ updateAgent }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const current = "Check my inbox every morning.";
const proposal = {
  id: "prop_1",
  kind: "add",
  before: null,
  after: "Always attach the invoice.",
};
const input = (instructions: string, proposalId?: string) => ({
  id: "a_lena",
  name: "Lena",
  role: "EA",
  color: "pink" as const,
  look: "",
  instructions,
  heartbeat: true,
  heartbeatEveryHours: 1 as const,
  heartbeatWorkHours: true,
  ...(proposalId ? { proposalId } : {}),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    user: { timezone: "UTC" },
  });
  mocks.conversationFindFirst.mockResolvedValue({
    id: "a_lena",
    agentInstructions: current,
  });
  mocks.setAgentHeartbeat.mockResolvedValue(null);
});

describe("updateAgent accepting a proposal", () => {
  it("applies the edit and marks the proposal accepted in one transaction", async () => {
    mocks.proposalFindFirst.mockResolvedValue(proposal);
    await caller.updateAgent(
      input(`${current}\nAlways attach the invoice.`, "prop_1"),
    );
    expect(mocks.proposalFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "prop_1", conversationId: "a_lena", status: "pending" },
    });
    expect(mocks.proposalUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "prop_1" },
      data: { status: "accepted" },
    });
    expect(mocks.conversationUpdate.mock.calls[0]?.[0]).toMatchObject({
      data: { agentInstructions: `${current}\nAlways attach the invoice.` },
    });
    expect(mocks.clearProposalsFlag).toHaveBeenCalledWith("a_lena");
    expect(mocks.recordActivity.mock.calls[0]?.[1]).toMatchObject({
      title: 'Accepted Lena\'s suggestion to add "Always attach the invoice."',
    });
  });

  it("refuses instructions that aren't exactly that edit", async () => {
    mocks.proposalFindFirst.mockResolvedValue(proposal);
    await expect(
      caller.updateAgent(input("Do whatever you like.", "prop_1")),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.proposalUpdate).not.toHaveBeenCalled();
    expect(mocks.conversationUpdate).not.toHaveBeenCalled();
  });

  it("refuses an edit that no longer applies to the current instructions", async () => {
    mocks.proposalFindFirst.mockResolvedValue({
      id: "prop_2",
      kind: "remove",
      before: "A line the user already deleted.",
      after: null,
    });
    await expect(
      caller.updateAgent(input(current, "prop_2")),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.conversationUpdate).not.toHaveBeenCalled();
  });

  it("refuses a proposal that is gone, decided or another agent's", async () => {
    mocks.proposalFindFirst.mockResolvedValue(null);
    await expect(
      caller.updateAgent(input(`${current}\nAlways attach the invoice.`, "prop_1")),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.conversationUpdate).not.toHaveBeenCalled();
  });

  it("leaves an ordinary save alone", async () => {
    await caller.updateAgent(input("New instructions."));
    expect(mocks.proposalFindFirst).not.toHaveBeenCalled();
    expect(mocks.conversationUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.clearProposalsFlag).not.toHaveBeenCalled();
    expect(mocks.recordActivity.mock.calls[0]?.[1]).toMatchObject({
      title: "Updated the agent Lena · EA",
    });
  });
});
