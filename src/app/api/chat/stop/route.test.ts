import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findInstance: vi.fn(),
  findConversation: vi.fn(),
  abortRun: vi.fn(),
  markRunEnded: vi.fn(),
  waitForRunEnd: vi.fn(),
  markRunStopped: vi.fn(),
  requestRunAbort: vi.fn(),
  clearStreamingMessage: vi.fn(),
}));

vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.findInstance },
    conversation: { findFirst: mocks.findConversation },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-registry", () => ({
  abortRun: mocks.abortRun,
  markRunEnded: mocks.markRunEnded,
  waitForRunEnd: mocks.waitForRunEnd,
  markRunStopped: mocks.markRunStopped,
  runIsFresh: (startedAt: Date | null) =>
    !!startedAt && Date.now() - startedAt.getTime() < 5 * 60 * 1000,
}));
vi.mock("~/server/clients/redis", () => ({
  requestRunAbort: mocks.requestRunAbort,
  clearStreamingMessage: mocks.clearStreamingMessage,
}));

import { POST } from "./route";

function stopRequest(): Request {
  return new Request("http://localhost/api/chat/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId: "conv_1" }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "user_1" } });
  mocks.findInstance.mockResolvedValue({ id: "inst_1" });
  mocks.abortRun.mockReturnValue(false);
  mocks.requestRunAbort.mockResolvedValue(undefined);
  mocks.clearStreamingMessage.mockResolvedValue(undefined);
  mocks.markRunEnded.mockResolvedValue(undefined);
});

describe("POST /api/chat/stop", () => {
  it("flags a run on another instance and answers once it has wound down", async () => {
    const claimedAt = new Date(Date.now() - 10_000);
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      activeRunStartedAt: claimedAt,
    });
    mocks.waitForRunEnd.mockResolvedValue(true);
    const marker = new Date(claimedAt.getTime() - 1);
    mocks.markRunStopped.mockResolvedValue(marker);

    const res = await POST(stopRequest());

    expect(await res.json()).toEqual({
      stopped: true,
      aborted: false,
      ended: true,
    });
    expect(mocks.requestRunAbort).toHaveBeenCalledWith("conv_1", claimedAt);
    // The DB marker reaches the run even with Redis off; the route waits
    // until the run has cleared it.
    expect(mocks.markRunStopped).toHaveBeenCalledWith("conv_1");
    expect(mocks.waitForRunEnd).toHaveBeenCalledWith(
      "conv_1",
      marker,
      expect.any(Number),
    );
  });

  it("leaves no abort flag behind when nothing is running", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      activeRunStartedAt: null,
    });

    const res = await POST(stopRequest());

    expect(await res.json()).toMatchObject({ ended: true });
    expect(mocks.requestRunAbort).not.toHaveBeenCalled();
    expect(mocks.waitForRunEnd).not.toHaveBeenCalled();
  });

  it("aborts a run in this process directly", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      activeRunStartedAt: new Date(),
    });
    mocks.abortRun.mockReturnValue(true);

    const res = await POST(stopRequest());

    expect(await res.json()).toMatchObject({ aborted: true, ended: true });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1");
    expect(mocks.clearStreamingMessage).toHaveBeenCalledWith(
      "inst_1",
      "conv_1",
    );
    expect(mocks.requestRunAbort).not.toHaveBeenCalled();
  });

  it("reports a run that didn't wind down in time", async () => {
    mocks.findConversation.mockResolvedValue({
      id: "conv_1",
      activeRunStartedAt: new Date(),
    });
    mocks.waitForRunEnd.mockResolvedValue(false);

    const res = await POST(stopRequest());

    expect(await res.json()).toMatchObject({ aborted: false, ended: false });
  });
});
