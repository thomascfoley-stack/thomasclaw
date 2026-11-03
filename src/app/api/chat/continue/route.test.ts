import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  findConversation: vi.fn(),
  handOffRun: vi.fn(),
  markRunEnded: vi.fn(),
  isRunAbortRequested: vi.fn(),
  clearRunAbortRequest: vi.fn(),
  isAssistantThreadRefused:
    vi.fn<(conversationKind: string, userId: string) => Promise<boolean>>(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: { CRON_SECRET: "cron-secret" } }));
vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findFirst: mocks.findConversation } },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-registry", () => ({
  handOffRun: mocks.handOffRun,
  markRunEnded: mocks.markRunEnded,
}));
vi.mock("~/server/clients/redis", () => ({
  isRunAbortRequested: mocks.isRunAbortRequested,
  clearRunAbortRequest: mocks.clearRunAbortRequest,
  clearStreamingMessage: vi.fn(),
  setStreamingMessage: vi.fn(),
}));
vi.mock("~/server/assistant/access", () => ({
  ASSISTANT_NOT_ENABLED_MESSAGE:
    "The Assistant is not enabled for this account.",
  isAssistantThreadRefused: mocks.isAssistantThreadRefused,
}));
vi.mock("../stream-store", () => ({ getStreamContext: () => null }));
vi.mock("../drive-run", () => ({ driveRunSegment: vi.fn() }));

import { POST } from "./route";

const claimedAt = "2026-10-21T19:00:00.000Z";

function continueRequest(
  body: Record<string, unknown> = {
    conversationId: "conv_1",
    instanceId: "inst_1",
    claimedAt,
    segment: 2,
  },
  authorization = "Bearer cron-secret",
): Request {
  return new Request("http://localhost/api/chat/continue", {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findConversation.mockResolvedValue({
    id: "conv_1",
    kind: "chat",
    instance: { userId: "user_1" },
  });
  mocks.isAssistantThreadRefused.mockResolvedValue(false);
  mocks.isRunAbortRequested.mockResolvedValue(false);
  mocks.markRunEnded.mockResolvedValue(undefined);
  mocks.clearRunAbortRequest.mockResolvedValue(undefined);
});

describe("POST /api/chat/continue", () => {
  it("rejects callers without the server secret", async () => {
    const res = await POST(continueRequest(undefined, "Bearer nope"));

    expect(res.status).toBe(401);
    expect(mocks.handOffRun).not.toHaveBeenCalled();
  });

  it("refuses a conversation that isn't the instance's", async () => {
    mocks.findConversation.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(404);
    expect(mocks.handOffRun).not.toHaveBeenCalled();
  });

  it("ends the chain when a stop landed during the handoff", async () => {
    mocks.isRunAbortRequested.mockResolvedValue(true);

    const res = await POST(continueRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ continued: false });
    expect(mocks.markRunEnded).toHaveBeenCalledWith(
      "conv_1",
      new Date(claimedAt),
    );
    expect(mocks.handOffRun).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("refuses when the previous segment no longer holds the claim", async () => {
    mocks.handOffRun.mockResolvedValue(null);

    const res = await POST(continueRequest());

    expect(res.status).toBe(409);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("takes over the claim and runs the segment in the background", async () => {
    mocks.handOffRun.mockResolvedValue({
      controller: new AbortController(),
      claimedAt: new Date("2026-10-21T19:04:00.000Z"),
    });

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    expect(mocks.handOffRun).toHaveBeenCalledWith(
      "conv_1",
      new Date(claimedAt),
    );
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it("ends an Assistant-thread run once the gate no longer lets the user in", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      kind: "assistant",
      instance: { userId: "user_1" },
    });
    mocks.isAssistantThreadRefused.mockResolvedValue(true);

    const res = await POST(continueRequest());

    expect(res.status).toBe(403);
    expect(await res.text()).toBe(
      "The Assistant is not enabled for this account.",
    );
    expect(mocks.isAssistantThreadRefused).toHaveBeenCalledWith(
      "assistant",
      "user_1",
    );
    // The previous segment's claim is released so the chat isn't left busy.
    expect(mocks.markRunEnded).toHaveBeenCalledWith(
      "conv_1",
      new Date(claimedAt),
    );
    expect(mocks.handOffRun).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("continues an Assistant-thread run the gate still allows", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      kind: "assistant",
      instance: { userId: "user_1" },
    });
    mocks.handOffRun.mockResolvedValue({
      controller: new AbortController(),
      claimedAt: new Date("2026-10-21T19:04:00.000Z"),
    });

    const res = await POST(continueRequest());

    expect(res.status).toBe(202);
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
  });

  it("rejects segment numbers past the chain cap", async () => {
    const res = await POST(
      continueRequest({
        conversationId: "conv_1",
        instanceId: "inst_1",
        claimedAt,
        segment: 999,
      }),
    );

    expect(res.status).toBe(400);
  });
});
