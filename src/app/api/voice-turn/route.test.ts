import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findInstance: vi.fn<() => Promise<{ id: string } | null>>(),
  findConversation: vi.fn<() => Promise<{ id: string } | null>>(),
  prepareAgentRun: vi.fn(),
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
  mocks.findConversation.mockResolvedValue({ id: "conv_1" });
});

describe("POST /api/voice-turn", () => {
  it("streams the turn", async () => {
    const res = await POST(voiceRequest());

    expect(res.status).toBe(200);
    await res.body?.cancel();
  });
});
