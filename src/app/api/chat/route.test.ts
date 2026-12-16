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
  markRunEnded: vi.fn(),
  findLastUser: vi.fn(),
  findReplies: vi.fn(),
  updateMessage: vi.fn(),
  deleteMessages: vi.fn(),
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
    message: {
      findFirst: mocks.findLastUser,
      findMany: mocks.findReplies,
      update: mocks.updateMessage,
      deleteMany: mocks.deleteMessages,
      updateMany: () => Promise.resolve({ count: 0 }),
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
  markRunEnded: mocks.markRunEnded,
  RUN_STALE_MS: 300_000,
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-segments", () => ({
  segmentStopConditions: () => [],
}));
vi.mock("~/server/clients/redis", () => ({
  setStreamingMessage: vi.fn(),
  getStreamingMessage: vi.fn(),
  clearStreamingMessage: () => Promise.resolve(),
  isRedisConfigured: () => false,
  slidingWindowAllow: vi.fn(),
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
  // A busy chat ends the request at the claim, before any run starts.
  mocks.tryClaimRun.mockResolvedValue(null);
});

describe("POST /api/chat", () => {
  it("lets an ordinary chat through to the run claim", async () => {
    const res = await POST(chatRequest());

    expect(res.status).toBe(409);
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

describe("POST /api/chat: retrying a message with a file", () => {
  const PNG = Buffer.from([137, 80, 78, 71]);
  const marker = {
    type: "file-attachment",
    name: "image.png",
    mediaType: "image/png",
    id: "file_1",
    size: PNG.length,
  };
  // The same message before the chat has reloaded: its bytes are still here.
  const live = (bytes: Buffer) => ({
    type: "file",
    filename: "image.png",
    mediaType: "image/png",
    url: `data:image/png;base64,${bytes.toString("base64")}`,
  });

  function retry(part: object): Promise<Response> {
    return POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          conversationId: "conv_1",
          trigger: "regenerate-message",
          messages: [{ role: "user", parts: [part] }],
        }),
      }),
    );
  }

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.tryClaimRun.mockResolvedValue({
      controller: new AbortController(),
      claimedAt: new Date(),
    });
    mocks.markRunEnded.mockResolvedValue(undefined);
    mocks.findReplies.mockResolvedValue([]);
    mocks.updateMessage.mockResolvedValue({});
    mocks.deleteMessages.mockResolvedValue({ count: 1 });
    // The run itself is out of scope: it ends in setup.
    mocks.prepareAgentRun.mockRejectedValue(new Error("stop here"));
    mocks.findLastUser.mockResolvedValue({
      id: "msg_1",
      createdAt: new Date(),
      content: [{ type: "text", text: "" }, marker],
    });
  });

  it.each([
    ["after a reload, when only its name is left", marker],
    ["before one", live(PNG)],
  ])("re-runs a message that is only a picture %s", async (_, part) => {
    await retry(part);

    expect(mocks.deleteMessages).toHaveBeenCalledTimes(1);
    expect(mocks.prepareAgentRun.mock.calls[0]?.[0]).toMatchObject({
      regenerate: true,
    });
  });

  it("drops the files from before a message the provider refused", async () => {
    await retry(marker);
    expect(mocks.updateMessage).not.toHaveBeenCalled();

    mocks.findReplies.mockResolvedValue([
      { content: [{ type: "text", text: "Too long", refused: true }] },
    ]);
    await retry(marker);

    expect(mocks.updateMessage).toHaveBeenCalledWith({
      where: { id: "msg_1" },
      data: {
        content: [
          { type: "text", text: "" },
          marker,
          { type: "retried", refused: true },
        ],
      },
    });
  });

  it("doesn't take another picture for the stored one", async () => {
    await retry(live(Buffer.from([1, 2, 3, 4, 5, 6])));

    expect(mocks.deleteMessages).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun.mock.calls[0]?.[0]).toMatchObject({
      regenerate: false,
    });
  });

  it("lets go of the chat when there is nothing left to run", async () => {
    mocks.findLastUser.mockResolvedValue(null);

    const res = await retry(marker);

    expect(res.status).toBe(400);
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).toHaveBeenCalledTimes(1);
  });
});
