import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: { CRON_SECRET: "cron-secret" as string | undefined },
  findInstance: vi.fn(),
  getTelegramActive: vi.fn(),
  claimTelegramContinuation: vi.fn(),
  runTelegramSegment: vi.fn(),
  sendTelegramMessage: vi.fn(),
  findConversation: vi.fn(),
  canUserIdUseAssistant: vi.fn<(userId: string) => Promise<boolean>>(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findFirst: mocks.findInstance },
    conversation: { findFirst: mocks.findConversation },
  },
}));
vi.mock("~/server/assistant/access", () => ({
  ASSISTANT_NOT_ENABLED_MESSAGE:
    "The Assistant is not enabled for this account.",
  canUserIdUseAssistant: mocks.canUserIdUseAssistant,
}));
vi.mock("~/server/assistant/thread/conversation", () => ({
  ASSISTANT_CONVERSATION_KIND: "assistant",
}));
vi.mock("~/server/clients/redis", () => ({
  getTelegramActive: mocks.getTelegramActive,
  claimTelegramContinuation: mocks.claimTelegramContinuation,
}));
vi.mock("~/server/clients/telegram", () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
vi.mock("../telegram-segment", () => ({
  runTelegramSegment: mocks.runTelegramSegment,
}));

import { POST } from "./route";

const validBody = {
  instanceId: "inst_1",
  chatId: "chat_1",
  updateId: 41,
  text: "Research all 109 rows",
  conversationId: "conv_tg",
  sentText: true,
  segment: 2,
};

function continueRequest(
  body: Record<string, unknown> = validBody,
  authorization = "Bearer cron-secret",
): Request {
  return new Request("http://localhost/api/telegram-webhook/continue", {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.CRON_SECRET = "cron-secret";
  mocks.findInstance.mockResolvedValue({
    id: "inst_1",
    userId: "user_1",
    assistantTelegram: false,
  });
  mocks.findConversation.mockResolvedValue({ kind: "chat" });
  mocks.canUserIdUseAssistant.mockResolvedValue(true);
  mocks.sendTelegramMessage.mockResolvedValue(undefined);
  mocks.getTelegramActive.mockResolvedValue(41);
  mocks.claimTelegramContinuation.mockResolvedValue(true);
  mocks.runTelegramSegment.mockResolvedValue(undefined);
});

describe("POST /api/telegram-webhook/continue", () => {
  it("rejects callers without the server secret", async () => {
    const res = await POST(continueRequest(undefined, "Bearer nope"));

    expect(res.status).toBe(401);
    expect(mocks.claimTelegramContinuation).not.toHaveBeenCalled();
  });

  it("fails closed when CRON_SECRET isn't set", async () => {
    mocks.env.CRON_SECRET = undefined;

    const res = await POST(continueRequest(undefined, "Bearer undefined"));

    expect(res.status).toBe(503);
  });

  it("rejects segment numbers past the chain cap", async () => {
    const res = await POST(continueRequest({ ...validBody, segment: 999 }));

    expect(res.status).toBe(400);
  });

  it("ends the chain when the chat was unlinked", async () => {
    mocks.findInstance.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(404);
    expect(mocks.findInstance).toHaveBeenCalledWith({
      where: { id: "inst_1", telegramChatId: "chat_1" },
      select: { id: true, userId: true, assistantTelegram: true },
    });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("ends the chain when a newer message superseded the run", async () => {
    mocks.getTelegramActive.mockResolvedValue(42);

    const res = await POST(continueRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ continued: false });
    expect(mocks.claimTelegramContinuation).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("refuses a segment that already started", async () => {
    mocks.claimTelegramContinuation.mockResolvedValue(false);

    const res = await POST(continueRequest());

    expect(res.status).toBe(409);
    expect(mocks.claimTelegramContinuation).toHaveBeenCalledWith(41, 2);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("continues once the active marker has expired", async () => {
    mocks.getTelegramActive.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
  });

  it("claims the segment and runs it in the background", async () => {
    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    const task = mocks.after.mock.calls[0]![0] as () => Promise<void>;
    await task();
    const segment = mocks.runTelegramSegment.mock.calls[0]![0] as {
      invocationStartedAt: number;
    };
    expect(segment).toMatchObject(validBody);
    expect(typeof segment.invocationStartedAt).toBe("number");
  });

  it("never checks the Assistant gate for an ordinary Telegram chain", async () => {
    mocks.canUserIdUseAssistant.mockResolvedValue(false);

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    expect(mocks.canUserIdUseAssistant).not.toHaveBeenCalled();
  });

  it("ends an Assistant-thread chain once the gate no longer lets the user in", async () => {
    mocks.findConversation.mockResolvedValue({ kind: "assistant" });
    mocks.canUserIdUseAssistant.mockResolvedValue(false);

    const res = await POST(continueRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ continued: false });
    expect(mocks.findConversation).toHaveBeenCalledWith({
      where: { id: "conv_tg", instanceId: "inst_1" },
      select: { kind: true },
    });
    expect(mocks.canUserIdUseAssistant).toHaveBeenCalledWith("user_1");
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(
      "chat_1",
      "The Assistant is not enabled for this account.",
    );
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("keeps an allowed Assistant-thread chain in that thread", async () => {
    mocks.findConversation.mockResolvedValue({ kind: "assistant" });

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    const task = mocks.after.mock.calls[0]![0] as () => Promise<void>;
    await task();
    expect(mocks.runTelegramSegment.mock.calls[0]![0]).toMatchObject({
      assistantThread: true,
    });
  });

  it("falls back to the routing flag when the run's conversation is gone", async () => {
    mocks.findConversation.mockResolvedValue(null);
    mocks.findInstance.mockResolvedValue({
      id: "inst_1",
      userId: "user_1",
      assistantTelegram: true,
    });
    mocks.canUserIdUseAssistant.mockResolvedValue(false);

    const res = await POST(continueRequest());

    expect(res.status).toBe(200);
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
