import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findInstance: vi.fn<() => Promise<{ id: string } | null>>(),
  findConversation: vi.fn<() => Promise<{ id: string; kind: string } | null>>(),
  prepareAgentRun: vi.fn(),
  isAssistantThreadRefused:
    vi.fn<(conversationKind: string, userId: string) => Promise<boolean>>(),
}));

vi.mock("~/env", () => ({
  env: { VOICE_WORKER_SHARED_SECRET: "voice-secret" },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.findInstance },
    conversation: { findFirst: mocks.findConversation },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/assistant/access", () => ({
  ASSISTANT_NOT_ENABLED_MESSAGE:
    "The Assistant is not enabled for this account.",
  isAssistantThreadRefused: mocks.isAssistantThreadRefused,
}));

import { POST } from "./route";

function voiceRequest(): Request {
  return new Request("http://localhost/api/voice-turn", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer voice-secret",
    },
    body: JSON.stringify({
      intent: "Read me today's brief",
      userId: "user_1",
      conversationId: "conv_1",
    }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findInstance.mockResolvedValue({ id: "inst_1" });
  mocks.findConversation.mockResolvedValue({ id: "conv_1", kind: "assistant" });
});

describe("POST /api/voice-turn and the Assistant gate", () => {
  it("refuses a turn in the Assistant thread once the gate closes", async () => {
    mocks.isAssistantThreadRefused.mockResolvedValue(true);

    const res = await POST(voiceRequest());

    expect(res.status).toBe(403);
    expect(mocks.isAssistantThreadRefused).toHaveBeenCalledWith(
      "assistant",
      "user_1",
    );
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
  });

  it("streams the turn when the gate allows it", async () => {
    mocks.isAssistantThreadRefused.mockResolvedValue(false);

    const res = await POST(voiceRequest());

    expect(res.status).toBe(200);
    await res.body?.cancel();
  });
});
