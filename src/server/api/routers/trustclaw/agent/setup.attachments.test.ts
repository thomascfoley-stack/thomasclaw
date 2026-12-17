import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Ai from "ai";

// What prepareAgentRun keeps of attached files and gives back to the model,
// and what a run does when the connected apps can't be reached.

const PROBLEM = "Your connected apps aren't available right now: no answer.";

type StoredRow = { role: string; content: unknown; createdAt: Date };
type CreateArgs = {
  data: {
    role: string;
    content: Array<Record<string, unknown>>;
    attachments?: { create: Array<Record<string, unknown>> };
  };
};

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  messageFindMany: vi.fn(),
  messageCreate: vi.fn(),
  messageUpdate: vi.fn(),
  attachmentFindMany: vi.fn(),
  loadConnectedApps: vi.fn(),
  agentConfig: null as null | {
    instructions: { content: string };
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
    user: {
      findUnique: vi.fn().mockResolvedValue({
        timezone: "UTC",
        email: "owner@example.com",
        emailVerified: true,
        name: "Owner",
      }),
    },
    conversation: {
      findFirst: vi.fn().mockResolvedValue({
        id: "c1",
        title: "Pictures",
        kind: "chat",
        lastPersonalityId: null,
        personalityId: null,
        memoryBucket: null,
        memberIds: [],
        isAgent: false,
        compactionCount: 0,
        memoryFlushCount: 0,
        lastCompactionSummary: null,
        lastCompactionAt: null,
      }),
      update: vi.fn().mockResolvedValue({}),
    },
    message: {
      findMany: mocks.messageFindMany,
      create: mocks.messageCreate,
      update: mocks.messageUpdate,
    },
    chatAttachment: { findMany: mocks.attachmentFindMany },
  },
}));
vi.mock("~/server/clients/hydradb", () => ({ isHydraConfigured: () => false }));
vi.mock("~/server/clients/composio", () => ({ hasComposioKey: () => true }));
vi.mock("~/server/clients/mcp", () => ({
  loadMcpTools: vi
    .fn()
    .mockResolvedValue({ tools: {}, close: () => Promise.resolve() }),
}));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/company/access", () => ({ isCompanyMember: () => false }));
vi.mock("~/server/lab/sample", () => ({ sampleLabComparison: vi.fn() }));
vi.mock("~/server/office/spaces/access", () => ({
  listSpacesForUser: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/server/office/spaces/company", () => ({
  ensureCompanyMembership: vi.fn(),
  recallCompanyBrain: vi.fn(),
}));
vi.mock("./connected-apps", () => ({
  loadConnectedApps: mocks.loadConnectedApps,
  connectedAppsNote: (problem: string) => `NOTE: ${problem}`,
}));
vi.mock("./resolve-model", () => ({
  resolveAgentModel: vi.fn().mockResolvedValue({}),
  usesChatCompletions: () => false,
  acceptsToolResultImages: () => false,
}));
vi.mock("./system-prompt", () => ({
  buildSystemPrompt: () => "system prompt",
}));
vi.mock("../activity-memory", () => ({ recordTurn: vi.fn() }));
vi.mock("./space-read-since", () => ({
  readSpaceSinceAsked: vi.fn().mockResolvedValue(false),
}));
vi.mock("./tools", () => ({ createCustomTools: () => ({}) }));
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
vi.mock("./compaction/run-compaction", () => ({ runCompaction: vi.fn() }));
vi.mock("./compaction/memory-flush", () => ({ runMemoryFlush: vi.fn() }));
vi.mock("./shared-recall", () => ({
  recallFromOtherAgents: vi.fn().mockResolvedValue([]),
  withoutRecalled: <T>(hits: T[]) => hits,
}));
vi.mock("./agent-profile-service", () => ({ refreshAgentProfile: vi.fn() }));
vi.mock("./room-decision", () => ({ saveRoomDecision: vi.fn() }));
vi.mock("./last-request", () => ({
  readLastRequest: vi.fn().mockResolvedValue(null),
  settleLastRequest: vi.fn().mockResolvedValue(null),
}));
vi.mock("./steer", () => ({
  isPending: () => false,
  steerPrompt: (text: string) => text,
  takePendingSteers: vi.fn().mockResolvedValue([]),
  withInjections: <T>(messages: T[]) => messages,
}));

import { prepareAgentRun } from "./setup";

const instance = {
  userId: "user_1",
  incognitoMode: false,
  activeMemoryBucket: "general",
  activeConversationId: "c1",
  activePersonalityId: null,
  soulPrompt: null,
  identityPrompt: null,
  userPrompt: null,
  anthropicModel: "claude-x",
  composioApiKey: "stored",
};
const PNG = Buffer.from([137, 80, 78, 71]);
const picture = {
  name: "cat.png",
  mediaType: "image/png",
  data: PNG.toString("base64"),
};
const askedWithPicture: StoredRow = {
  role: "user",
  content: [
    { type: "text", text: "What is this?" },
    {
      type: "file-attachment",
      name: "cat.png",
      mediaType: "image/png",
      id: "file_1",
      size: PNG.length,
    },
  ],
  createdAt: new Date("2026-12-15T10:00:00.000Z"),
};
const turnWithPicture = {
  role: "user",
  content: [
    { type: "text", text: "What is this?" },
    { type: "image", image: new Uint8Array(PNG), mediaType: "image/png" },
  ],
};

// The stored transcript, oldest first; the loader reads newest first.
function history(...rows: StoredRow[]) {
  mocks.messageFindMany.mockResolvedValue([...rows].reverse());
}

function run(over: Partial<Parameters<typeof prepareAgentRun>[0]> = {}) {
  return prepareAgentRun({
    instanceId: "inst_1",
    userMessage: "What is this?",
    source: "web",
    conversationId: "c1",
    ...over,
  });
}

function storedUserRow() {
  const rows = mocks.messageCreate.mock.calls.map(
    (call) => (call[0] as CreateArgs).data,
  );
  return rows.find((row) => row.role === "user");
}

beforeEach(() => {
  mocks.instanceFindUnique.mockReset().mockResolvedValue(instance);
  mocks.messageFindMany.mockReset().mockResolvedValue([]);
  mocks.messageCreate
    .mockReset()
    .mockResolvedValue({ id: "m1", createdAt: new Date() });
  mocks.messageUpdate.mockReset().mockResolvedValue({});
  mocks.attachmentFindMany.mockReset().mockResolvedValue([
    {
      id: "file_1",
      name: "cat.png",
      mimeType: "image/png",
      data: new Uint8Array(PNG),
    },
  ]);
  mocks.loadConnectedApps
    .mockReset()
    .mockResolvedValue({ tools: {}, problem: null });
  mocks.agentConfig = null;
});

describe("prepareAgentRun: attached files", () => {
  it("keeps a file beside the message that names it", async () => {
    await run({ attachments: [picture] });

    const row = storedUserRow();
    const [kept] = row?.attachments?.create ?? [];
    expect(kept).toMatchObject({
      instanceId: "inst_1",
      name: "cat.png",
      mimeType: "image/png",
      data: new Uint8Array(PNG),
    });
    expect(row?.content[1]).toEqual({
      type: "file-attachment",
      name: "cat.png",
      mediaType: "image/png",
      id: kept?.id,
      size: PNG.length,
    });
  });

  it("keeps nothing in incognito, and still shows it to the model", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      ...instance,
      incognitoMode: true,
    });

    const { result } = await run({ attachments: [picture] });

    const row = storedUserRow();
    expect(row).not.toHaveProperty("attachments");
    expect(row?.content[1]).not.toHaveProperty("id");
    expect(result.messages).toEqual([turnWithPicture]);
  });

  it("gives an earlier picture back with the next message", async () => {
    history(askedWithPicture, {
      role: "assistant",
      content: [{ type: "text", text: "A cat." }],
      createdAt: new Date("2026-12-15T10:00:05.000Z"),
    });

    const { result } = await run({ userMessage: "What colour is it?" });

    expect(result.messages).toMatchObject([
      turnWithPicture,
      { role: "assistant", content: "A cat." },
      { role: "user", content: "What colour is it?" },
    ]);
  });

  it("asks again with the picture on a retry, without a second copy", async () => {
    history(askedWithPicture);

    const { result } = await run({ regenerate: true });

    expect(result.messages).toEqual([turnWithPicture]);
    expect(storedUserRow()).toBeUndefined();
  });
});

describe("prepareAgentRun: connected apps that can't be reached", () => {
  const finish = () =>
    mocks.agentConfig?.onFinish({
      totalUsage: {},
      steps: [
        {
          toolCalls: [],
          toolResults: [],
          content: [],
          text: "Hello.",
          usage: {},
        },
      ],
    });
  const savedReply = () =>
    (
      mocks.messageUpdate.mock.calls[0]?.[0] as {
        data: { content: unknown };
      }
    ).data.content;

  beforeEach(() => {
    mocks.loadConnectedApps.mockResolvedValue({ tools: {}, problem: PROBLEM });
  });

  it("answers anyway, and says why under the reply", async () => {
    await run();
    await finish();

    expect(mocks.agentConfig?.instructions.content).toBe(
      `system prompt\n\nNOTE: ${PROBLEM}`,
    );
    expect(savedReply()).toEqual([
      { type: "text", text: "Hello." },
      { type: "text", text: `\n\n${PROBLEM}` },
    ]);
  });

  it("doesn't repeat it under the next reply", async () => {
    history(
      {
        role: "user",
        content: [{ type: "text", text: "Hi" }],
        createdAt: new Date("2026-12-15T10:00:00.000Z"),
      },
      {
        role: "assistant",
        content: [{ type: "text", text: `Hello.\n\n${PROBLEM}` }],
        createdAt: new Date("2026-12-15T10:00:05.000Z"),
      },
    );

    await run();
    await finish();

    expect(savedReply()).toEqual([{ type: "text", text: "Hello." }]);
  });
});
