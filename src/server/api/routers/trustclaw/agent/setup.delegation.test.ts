import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Ai from "ai";

// What a run is allowed to do with the user's other agents is decided in
// prepareAgentRun: this pins which runs get delegate_to_agent, and that
// shared recall feeds the prompt without ever failing a run.

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  userFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  createCustomTools: vi.fn(),
  listSpacesForUser: vi.fn(),
  buildSystemPrompt: vi.fn(),
  recallFromOtherAgents: vi.fn(),
  saveRoomDecision: vi.fn(),
  refreshAgentProfile: vi.fn(),
  recordTurn: vi.fn(),
  messageCreate: vi.fn(),
  agentConfig: null as null | {
    onFinish: (result: {
      totalUsage: object;
      steps: object[];
    }) => Promise<void>;
  },
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  ToolLoopAgent: class {
    constructor(config: NonNullable<typeof mocks.agentConfig>) {
      mocks.agentConfig = config;
    }
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    user: { findUnique: mocks.userFindUnique },
    conversation: {
      findFirst: mocks.conversationFindFirst,
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
    personality: { findUnique: vi.fn().mockResolvedValue(null) },
    message: {
      create: mocks.messageCreate,
      update: vi.fn().mockResolvedValue({}),
    },
  },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => false,
}));
vi.mock("~/server/clients/composio", () => ({
  hasComposioKey: () => true,
  getComposioForInstance: vi.fn().mockResolvedValue({
    client: {
      create: vi.fn().mockResolvedValue({ tools: () => Promise.resolve({}) }),
    },
    composioUserId: "trustclaw_user_1",
  }),
}));
vi.mock("~/server/clients/mcp", () => ({
  loadMcpTools: vi
    .fn()
    .mockResolvedValue({ tools: {}, close: () => Promise.resolve() }),
}));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/company/access", () => ({ isCompanyMember: () => false }));
vi.mock("~/server/office/spaces/access", () => ({
  listSpacesForUser: mocks.listSpacesForUser,
}));
vi.mock("~/server/office/spaces/company", () => ({
  ensureCompanyMembership: vi.fn(),
  recallCompanyBrain: vi.fn(),
}));
vi.mock("./resolve-model", () => ({
  resolveAgentModel: vi.fn().mockResolvedValue({}),
  usesChatCompletions: () => true,
  acceptsToolResultImages: () => false,
}));
vi.mock("./system-prompt", () => ({
  buildSystemPrompt: mocks.buildSystemPrompt,
}));
vi.mock("../activity-memory", () => ({ recordTurn: mocks.recordTurn }));
vi.mock("./tools", () => ({
  createCustomTools: mocks.createCustomTools,
  createRadarReadTools: () => ({}),
}));
vi.mock("./turn-recall", () => {
  const nothing = { relevant: [] };
  return { NO_MEMORIES: nothing, recallForTurn: () => nothing };
});
vi.mock("../skill-service", () => ({
  getEnabledSkills: vi.fn().mockResolvedValue([]),
}));
vi.mock("../skill-retrieval", () => ({
  selectSkillsForTurn: vi.fn().mockResolvedValue([]),
}));
vi.mock("./context/build-context", () => ({
  loadContextMessages: vi.fn().mockResolvedValue([]),
  buildContext: () => [{ role: "user", content: "hello" }],
  dropUnansweredUserTurns: <T>(rows: T[]) => rows,
  toPrismaJson: <T>(value: T) => value,
  toPlainRecordSafe: () => ({}),
  runPostResponseTasks: vi.fn(),
  sanitizeString: (text: string) => text,
  deepSanitize: <T>(value: T) => value,
}));
vi.mock("./last-request", () => ({
  readLastRequest: vi.fn().mockResolvedValue(null),
  settleLastRequest: vi.fn().mockResolvedValue(null),
}));
vi.mock("./shared-recall", () => ({
  recallFromOtherAgents: mocks.recallFromOtherAgents,
  withoutRecalled: <T>(hits: T[]) => hits,
}));
vi.mock("./agent-profile-service", () => ({
  refreshAgentProfile: mocks.refreshAgentProfile,
}));
vi.mock("./room-decision", () => ({
  saveRoomDecision: mocks.saveRoomDecision,
}));

import { prepareAgentRun } from "./setup";

type ToolOptions = {
  delegate?: boolean;
  agents?: {
    conversationId: string;
    name: string;
    remember?: boolean;
    room?: boolean;
    onSpaceRead?: () => void;
  } | null;
  spaces?: { spaces: object[] } | null;
};
type PromptParams = {
  spaces?: string[];
  canDelegate?: boolean;
  handoffFrom?: string | null;
  sharedRecall?: unknown[];
};

const conversation = {
  id: "c1",
  title: "Finance",
  kind: "chat",
  lastPersonalityId: null,
  personalityId: null,
  memoryBucket: null,
  memberIds: [],
  isAgent: true,
  agentRole: null,
  agentInstructions: null,
  compactionCount: 0,
  memoryFlushCount: 0,
  lastCompactionSummary: null,
  lastCompactionAt: null,
};
const instance = {
  userId: "user_1",
  incognitoMode: false,
  activeMemoryBucket: "general",
  activeConversationId: "c1",
  activePersonalityId: null,
  soulPrompt: null,
  identityPrompt: null,
  userPrompt: null,
  anthropicModel: "moonshot/kimi-k3",
};
const scout = { kind: "agent", from: "Scout", text: "Dana owns Acme." };

async function prepare(
  over: Partial<Parameters<typeof prepareAgentRun>[0]> = {},
) {
  await prepareAgentRun({
    instanceId: "inst_1",
    userMessage: "Who owns Acme?",
    source: "web",
    conversationId: "c1",
    ...over,
  });
  const tools = mocks.createCustomTools.mock.calls[0]?.[2] as ToolOptions;
  const prompt = mocks.buildSystemPrompt.mock.calls[0]?.[0] as PromptParams;
  return { tools, prompt };
}

beforeEach(() => {
  mocks.instanceFindUnique.mockReset().mockResolvedValue(instance);
  mocks.userFindUnique.mockReset().mockResolvedValue({
    timezone: "UTC",
    email: "owner@example.com",
    emailVerified: true,
    name: "Owner",
  });
  mocks.conversationFindFirst.mockReset().mockResolvedValue(conversation);
  mocks.createCustomTools.mockReset().mockReturnValue({});
  mocks.listSpacesForUser.mockReset().mockResolvedValue([]);
  mocks.buildSystemPrompt.mockReset().mockReturnValue("system prompt");
  mocks.recallFromOtherAgents.mockReset().mockResolvedValue([scout]);
  mocks.saveRoomDecision.mockReset();
  mocks.refreshAgentProfile.mockReset();
  mocks.recordTurn.mockReset();
  mocks.messageCreate.mockReset().mockResolvedValue({ id: "m1" });
  mocks.agentConfig = null;
});

// Runs the agent's onFinish, as the tool loop does when a reply lands.
async function finish() {
  if (!mocks.agentConfig) throw new Error("no agent was built");
  await mocks.agentConfig.onFinish({ totalUsage: {}, steps: [] });
}

describe("prepareAgentRun: delegation", () => {
  it("lets an ordinary run hand work to another agent", async () => {
    const { tools, prompt } = await prepare();
    expect(tools.delegate).toBe(true);
    expect(tools.agents).toEqual({
      conversationId: "c1",
      name: "Finance",
      remember: true,
      room: false,
      onSpaceRead: expect.any(Function) as () => void,
    });
    expect(prompt.canDelegate).toBe(true);
    expect(prompt.handoffFrom).toBeNull();
  });

  it("gives a consulted agent no way to ask or delegate onward", async () => {
    const { tools, prompt } = await prepare({ consult: { from: "Atlas" } });
    expect(tools.delegate).toBe(false);
    expect(tools.agents).toBeNull();
    expect(prompt.canDelegate).toBe(false);
  });

  it("keeps a heartbeat from handing work over", async () => {
    const { tools, prompt } = await prepare({ heartbeat: true });
    expect(tools.delegate).toBe(false);
    expect(prompt.canDelegate).toBe(false);
  });

  it("lets a delegated run act and ask, but never delegate onward", async () => {
    const { tools, prompt } = await prepare({
      handoff: { id: "h1", from: "Chief of staff" },
    });
    expect(tools.delegate).toBe(false);
    expect(tools.agents).toMatchObject({ conversationId: "c1" });
    expect(prompt.canDelegate).toBe(false);
    expect(prompt.handoffFrom).toBe("Chief of staff");
  });

  it("never offers delegation in incognito", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      ...instance,
      incognitoMode: true,
    });
    const { tools, prompt } = await prepare();
    expect(tools.delegate).toBe(false);
    expect(prompt.canDelegate).toBe(false);
  });
});

// Reading a space leaves a line in its log.
describe("prepareAgentRun: the spaces the person is in", () => {
  const inSpace = async (incognitoMode: boolean) => {
    mocks.listSpacesForUser.mockResolvedValue([
      { id: "team", name: "Team", company: false },
    ]);
    mocks.instanceFindUnique.mockResolvedValue({ ...instance, incognitoMode });
    const { tools, prompt } = await prepare();
    return { tool: tools.spaces?.spaces.length ?? 0, prompt: prompt.spaces };
  };

  it("are offered without the site's HydraDB, and not in incognito", async () => {
    expect(await inSpace(false)).toEqual({ tool: 1, prompt: ["Team"] });
    mocks.createCustomTools.mockClear();
    mocks.buildSystemPrompt.mockClear();
    expect(await inSpace(true)).toEqual({ tool: 0, prompt: [] });
  });
});

describe("prepareAgentRun: a room's asks stay in the room", () => {
  const storedTypes = () =>
    mocks.messageCreate.mock.calls.map(
      (call) =>
        (call[0] as { data: { role: string; messageType?: string } }).data,
    );

  it("tells ask_agent when the asking chat is a room", async () => {
    mocks.conversationFindFirst.mockResolvedValue({
      ...conversation,
      id: "croom",
      title: "Launch",
      isAgent: false,
      memberIds: ["c1", "c2"],
    });
    const { tools } = await prepare({ conversationId: "croom" });
    expect(tools.agents).toMatchObject({ name: "Launch", room: true });
  });

  it("stores a room's ask and the member's answer hidden in the member's thread", async () => {
    await prepare({ consult: { from: "Launch", hidden: true } });
    expect(storedTypes()).toMatchObject([
      { role: "user", messageType: "hidden" },
      { role: "assistant", messageType: "hidden" },
    ]);
  });

  it("keeps an ask from another agent visible in the thread", async () => {
    await prepare({ consult: { from: "Atlas" } });
    const rows = storedTypes();
    expect(rows.map((row) => row.role)).toEqual(["user", "assistant"]);
    expect(rows.some((row) => "messageType" in row)).toBe(false);
  });
});

describe("prepareAgentRun: shared recall", () => {
  it("recalls what other agents concluded on every run, a consult included", async () => {
    const { prompt } = await prepare({ consult: { from: "Atlas" } });
    expect(mocks.recallFromOtherAgents).toHaveBeenCalledWith({
      instanceId: "inst_1",
      selfConversationId: "c1",
      query: "Who owns Acme?",
    });
    expect(prompt.sharedRecall).toEqual([scout]);
  });

  it("recalls nothing in incognito or when the request turned memory off", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      ...instance,
      incognitoMode: true,
    });
    expect((await prepare()).prompt.sharedRecall).toEqual([]);

    mocks.instanceFindUnique.mockResolvedValue(instance);
    mocks.createCustomTools.mockClear();
    mocks.buildSystemPrompt.mockClear();
    const optedOut = await prepare({
      userMessage: "Answer without memory: who owns Acme?",
    });
    expect(optedOut.prompt.sharedRecall).toEqual([]);
    expect(optedOut.tools.agents).toMatchObject({ remember: false });
    expect(mocks.recallFromOtherAgents).not.toHaveBeenCalled();
  });
});

describe("prepareAgentRun: what a finished turn leaves behind", () => {
  const room = {
    ...conversation,
    id: "croom",
    title: "Launch",
    isAgent: false,
    memberIds: ["c1", "c2"],
  };

  it("saves a room's turn as its decision, under the room and this reply", async () => {
    mocks.conversationFindFirst.mockResolvedValue(room);
    await prepare({ conversationId: "croom", userMessage: "Ship Friday?" });
    await finish();

    expect(mocks.saveRoomDecision).toHaveBeenCalledWith({
      instanceId: "inst_1",
      roomId: "croom",
      roomName: "Launch",
      assistantMessageId: "m1",
      userText: "Ship Friday?",
      parts: [],
    });
    expect(mocks.refreshAgentProfile).not.toHaveBeenCalled();
  });

  it("saves no decision from what a member read in a shared space", async () => {
    mocks.conversationFindFirst.mockResolvedValue(room);
    const { tools } = await prepare({ conversationId: "croom" });
    tools.agents?.onSpaceRead?.();
    await finish();
    expect(mocks.recordTurn).toHaveBeenCalled();
    expect(mocks.saveRoomDecision).not.toHaveBeenCalled();
  });

  it("refreshes an agent's profile after it worked, and saves no room decision for it", async () => {
    await prepare();
    await finish();
    expect(mocks.refreshAgentProfile).toHaveBeenCalledWith({
      instanceId: "inst_1",
      conversationId: "c1",
    });
    expect(mocks.saveRoomDecision).not.toHaveBeenCalled();
  });

  it("leaves nothing behind in incognito or when the request turned memory off", async () => {
    mocks.conversationFindFirst.mockResolvedValue({ ...room, isAgent: true });
    await prepare({
      conversationId: "croom",
      userMessage: "Answer without memory: ship Friday?",
    });
    await finish();

    mocks.instanceFindUnique.mockResolvedValue({
      ...instance,
      incognitoMode: true,
    });
    await prepare({ conversationId: "croom" });
    await finish();

    expect(mocks.saveRoomDecision).not.toHaveBeenCalled();
    expect(mocks.refreshAgentProfile).not.toHaveBeenCalled();
    expect(mocks.recordTurn).not.toHaveBeenCalled();
  });
});
