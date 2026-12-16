import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findInstance: vi.fn(),
  generateText: vi.fn(),
}));
vi.mock("ai", () => ({ generateText: mocks.generateText }));
vi.mock("~/server/auth", () => ({
  auth: {
    api: { getSession: () => Promise.resolve({ user: { id: "user_1" } }) },
  },
}));
vi.mock("~/server/clients/db", () => ({
  db: { composioClawInstance: { findUnique: mocks.findInstance } },
}));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: (_instanceId: string, modelId: string) =>
    Promise.resolve(modelId),
}));

import { maxDuration, POST } from "./route";

const brief = async () => {
  const res = await POST(
    new Request("http://localhost/api/voice/brief", {
      method: "POST",
      body: JSON.stringify({ text: "You have **two** meetings. One is at 9." }),
    }),
  );
  return (await res.json()) as object;
};

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.generateText.mockReset();
  mocks.findInstance.mockResolvedValue({
    id: "inst_1",
    anthropicModel: "claude-sonnet-5-5",
    agentAModel: "moonshot/kimi-k3",
  });
});

describe("POST /api/voice/brief", () => {
  it("leaves the voice model room to think, and asks Kimi to think little", async () => {
    mocks.generateText.mockResolvedValue({ text: "Two meetings today." });
    await expect(brief()).resolves.toEqual({ brief: "Two meetings today." });
    expect(mocks.generateText.mock.calls[0]?.[0]).toMatchObject({
      model: "moonshot/kimi-k3",
      maxOutputTokens: 16_000,
      providerOptions: { openai: { reasoningEffort: "low" } },
    });
  });

  it("gives up on a slow model in time to answer with the first sentence", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(AbortSignal.abort(new Error("too slow")));
    mocks.generateText.mockImplementation(
      ({ abortSignal }: { abortSignal?: AbortSignal }) => {
        abortSignal?.throwIfAborted();
        return Promise.resolve({ text: "too late" });
      },
    );
    await expect(brief()).resolves.toEqual({ brief: "You have two meetings." });
    expect(timeout.mock.calls[0]?.[0]).toBeLessThan(maxDuration * 1000);
  });
});
