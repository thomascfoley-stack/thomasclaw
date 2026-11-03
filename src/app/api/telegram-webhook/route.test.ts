import { beforeEach, describe, expect, it, vi } from "vitest";

type InstanceRow = { id: string; userId: string; assistantTelegram: boolean };
type SegmentParams = { assistantThread: boolean; instanceId: string };

const mocks = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<void>) => void>(),
  findInstance: vi.fn<() => Promise<InstanceRow | null>>(),
  claimTelegramUpdate: vi.fn<(updateId: number) => Promise<boolean>>(),
  setTelegramActive:
    vi.fn<(instanceId: string, updateId: number) => Promise<void>>(),
  runTelegramSegment: vi.fn<(params: SegmentParams) => Promise<void>>(),
  sendTelegramMessage: vi.fn<(chatId: string, text: string) => Promise<void>>(),
  canUserIdUseAssistant: vi.fn<(userId: string) => Promise<boolean>>(),
}));

vi.mock("next/server", () => ({
  after: mocks.after,
  NextResponse: {
    json: (body: Record<string, unknown>, init?: ResponseInit) =>
      Response.json(body, init),
  },
}));
vi.mock("~/env", () => ({
  env: {
    TELEGRAM_BOT_TOKEN: "bot-token",
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
    NEXT_PUBLIC_APP_URL: "https://app.test",
  },
}));
vi.mock("~/generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
}));
vi.mock("~/server/clients/db", () => ({
  db: { composioClawInstance: { findUnique: mocks.findInstance } },
}));
vi.mock("~/server/clients/telegram", () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivity: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/agent/error-parser", () => ({
  parseAgentError: () => "error",
}));
vi.mock("~/server/clients/redis", () => ({
  claimTelegramUpdate: mocks.claimTelegramUpdate,
  setTelegramActive: mocks.setTelegramActive,
}));
vi.mock("~/server/assistant/access", () => ({
  canUserIdUseAssistant: mocks.canUserIdUseAssistant,
}));
vi.mock("./telegram-segment", () => ({
  runTelegramSegment: mocks.runTelegramSegment,
}));

import { POST } from "./route";

function telegramRequest(): Request {
  return new Request("http://localhost/api/telegram-webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "hook-secret",
    },
    body: JSON.stringify({
      update_id: 41,
      message: {
        message_id: 7,
        date: 1_761_000_000,
        chat: { id: 1234, type: "private" },
        text: "What's on today?",
      },
    }),
  });
}

async function routedSegment(): Promise<SegmentParams | undefined> {
  const res = await POST(telegramRequest());
  expect(res.status).toBe(200);
  const task = mocks.after.mock.calls[0]?.[0];
  await task;
  return mocks.runTelegramSegment.mock.calls[0]?.[0];
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.claimTelegramUpdate.mockResolvedValue(true);
  mocks.setTelegramActive.mockResolvedValue(undefined);
  mocks.runTelegramSegment.mockResolvedValue(undefined);
  mocks.sendTelegramMessage.mockResolvedValue(undefined);
  mocks.canUserIdUseAssistant.mockResolvedValue(true);
  mocks.findInstance.mockResolvedValue({
    id: "inst_1",
    userId: "user_1",
    assistantTelegram: true,
  });
});

describe("POST /api/telegram-webhook routing to the Assistant", () => {
  it("routes to the Assistant thread while the gate lets the user in", async () => {
    const segment = await routedSegment();

    expect(mocks.canUserIdUseAssistant).toHaveBeenCalledWith("user_1");
    expect(segment).toMatchObject({
      instanceId: "inst_1",
      assistantThread: true,
    });
  });

  it("falls back to the ordinary Telegram thread once the gate closes", async () => {
    mocks.canUserIdUseAssistant.mockResolvedValue(false);

    const segment = await routedSegment();

    expect(segment).toMatchObject({ assistantThread: false });
  });

  it("never checks the gate for a user who didn't route Telegram there", async () => {
    mocks.findInstance.mockResolvedValue({
      id: "inst_1",
      userId: "user_1",
      assistantTelegram: false,
    });

    const segment = await routedSegment();

    expect(mocks.canUserIdUseAssistant).not.toHaveBeenCalled();
    expect(segment).toMatchObject({ assistantThread: false });
  });
});
