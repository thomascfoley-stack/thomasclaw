import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  findConversation: vi.fn(),
  prepareAgentRun: vi.fn(),
  handOffRun: vi.fn(),
  markRunEnded: vi.fn(),
  isRunAbortRequested: vi.fn(),
  clearRunAbortRequest: vi.fn(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: { CRON_SECRET: "cron-secret" } }));
vi.mock("~/server/clients/db", () => ({
  db: {
    conversation: { findFirst: mocks.findConversation },
    message: { create: vi.fn() },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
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

  it("goes on with the request of the segment before it", async () => {
    mocks.handOffRun.mockResolvedValue({
      controller: new AbortController(),
      claimedAt: new Date("2026-10-21T19:04:00.000Z"),
    });
    mocks.prepareAgentRun.mockRejectedValue(new Error("far enough"));
    await POST(continueRequest());
    const work = mocks.after.mock.calls[0]?.[0] as () => Promise<void>;
    await work().catch(() => undefined);

    const params = mocks.prepareAgentRun.mock.calls[0]?.[0] as object;
    expect(params).toMatchObject({
      conversationId: "conv_1",
      userMessageType: "hidden",
      continues: true,
    });
    // Read from the chat itself (last-request.ts).
    expect(params).not.toHaveProperty("recallQuery");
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
