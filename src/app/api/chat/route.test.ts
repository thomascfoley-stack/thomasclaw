import { beforeEach, describe, expect, it, vi } from "vitest";

type ClaimResult = { controller: AbortController; claimedAt: Date } | null;

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<{ user: { id: string } } | null>>(),
  findInstance: vi.fn<() => Promise<{ id: string; userId: string } | null>>(),
  findConversation:
    vi.fn<
      (args: {
        where: Record<string, unknown>;
      }) => Promise<{ id: string; kind: string } | null>
    >(),
  countConversations: vi.fn<() => Promise<number>>(),
  tryClaimRun: vi.fn<(conversationId: string) => Promise<ClaimResult>>(),
  prepareAgentRun: vi.fn(),
  isAssistantThreadRefused:
    vi.fn<(conversationKind: string, userId: string) => Promise<boolean>>(),
}));

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.findInstance },
    conversation: {
      findFirst: mocks.findConversation,
      count: mocks.countConversations,
    },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/api/routers/trustclaw/agent/error-parser", () => ({
  parseAgentError: () => "error",
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-registry", () => ({
  tryClaimRun: mocks.tryClaimRun,
  markRunEnded: vi.fn(),
  RUN_STALE_MS: 300_000,
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-segments", () => ({
  segmentStopConditions: () => [],
}));
vi.mock("~/server/clients/redis", () => ({
  setStreamingMessage: vi.fn(),
  getStreamingMessage: vi.fn(),
  clearStreamingMessage: vi.fn(),
  isRedisConfigured: () => false,
  slidingWindowAllow: vi.fn(),
}));
vi.mock("~/server/assistant/access", () => ({
  ASSISTANT_NOT_ENABLED_MESSAGE:
    "The Assistant is not enabled for this account.",
  isAssistantThreadRefused: mocks.isAssistantThreadRefused,
}));
vi.mock("./stream-store", () => ({ getStreamContext: () => null }));
vi.mock("./drive-run", () => ({ driveRunSegment: vi.fn() }));

import { POST } from "./route";

function chatRequest(): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      conversationId: "conv_1",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
    }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "user_1" } });
  mocks.findInstance.mockResolvedValue({ id: "inst_1", userId: "user_1" });
  mocks.findConversation.mockResolvedValue({ id: "conv_1", kind: "chat" });
  mocks.countConversations.mockResolvedValue(0);
  mocks.isAssistantThreadRefused.mockResolvedValue(false);
  // A busy chat ends the request at the claim, before any run starts.
  mocks.tryClaimRun.mockResolvedValue(null);
});

describe("POST /api/chat and the Assistant gate", () => {
  it("refuses the Assistant thread with a 403 before any run claim", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      kind: "assistant",
    });
    mocks.isAssistantThreadRefused.mockResolvedValue(true);

    const res = await POST(chatRequest());

    expect(res.status).toBe(403);
    expect(await res.text()).toBe(
      "The Assistant is not enabled for this account.",
    );
    expect(mocks.isAssistantThreadRefused).toHaveBeenCalledWith(
      "assistant",
      "user_1",
    );
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
  });

  it("lets an ordinary chat through to the run claim", async () => {
    const res = await POST(chatRequest());

    expect(res.status).toBe(409);
    expect(mocks.isAssistantThreadRefused).toHaveBeenCalledWith(
      "chat",
      "user_1",
    );
    expect(mocks.tryClaimRun).toHaveBeenCalledWith("conv_1");
  });
});

describe("POST /api/chat and deleted agents", () => {
  it("looks the chat up among the caller's live conversations only", async () => {
    mocks.findConversation.mockResolvedValue(null);

    const res = await POST(chatRequest());

    expect(res.status).toBe(404);
    expect(mocks.findConversation.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "conv_1", instanceId: "inst_1", deletedAt: null },
    });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
  });
});
