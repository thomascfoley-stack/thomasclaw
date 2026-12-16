import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";

const mocks = vi.hoisted(() => ({
  messageUpdateMany: vi.fn(),
  messageDeleteMany: vi.fn(),
  messageFindUnique: vi.fn(),
  messageUpdate: vi.fn(),
  conversationFindUnique: vi.fn(),
  markRunEnded: vi.fn(),
  releaseLocalController: vi.fn(),
  isRunAbortRequested: vi.fn(),
  isRunStopMarked: vi.fn(),
  clearRunAbortRequest: vi.fn(),
  clearStreamingMessage: vi.fn(),
  settleLastRequest: vi.fn(),
  fetch: vi.fn(),
}));

const mockEnv = vi.hoisted(() => ({
  env: {
    NEXT_PUBLIC_APP_URL: "https://app.test",
    CRON_SECRET: "cron-secret",
  },
}));
vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/db", () => ({
  db: {
    message: {
      updateMany: mocks.messageUpdateMany,
      deleteMany: mocks.messageDeleteMany,
      findUnique: mocks.messageFindUnique,
      update: mocks.messageUpdate,
    },
    conversation: { findUnique: mocks.conversationFindUnique },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-registry", () => ({
  markRunEnded: mocks.markRunEnded,
  releaseLocalController: mocks.releaseLocalController,
  isRunStopMarked: mocks.isRunStopMarked,
}));
vi.mock("~/server/api/routers/trustclaw/agent/last-request", () => ({
  settleLastRequest: mocks.settleLastRequest,
}));
vi.mock("~/server/clients/redis", () => ({
  isRedisConfigured: () => false,
  isRunAbortRequested: mocks.isRunAbortRequested,
  clearRunAbortRequest: mocks.clearRunAbortRequest,
  clearStreamingMessage: mocks.clearStreamingMessage,
}));
vi.mock("~/server/api/routers/trustclaw/agent/context/build-context", () => ({
  toPlainRecordSafe: (v: Record<string, unknown>) => v,
  toPrismaJson: (v: unknown) => v,
}));

import { driveRunSegment } from "./drive-run";
import { SEGMENT_NOTICES } from "~/server/api/routers/trustclaw/agent/run-segments";

type Part = Record<string, unknown> & { type: string };
const claimedAt = new Date("2026-10-21T19:00:00.000Z");

function fakeResult(parts: Part[], opts: { hangUntil?: AbortSignal } = {}) {
  return {
    fullStream: (async function* () {
      for (const part of parts) yield part;
      if (opts.hangUntil) {
        const signal = opts.hangUntil;
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          signal.addEventListener("abort", () => resolve());
        });
        yield { type: "abort" };
      }
    })(),
  } as unknown as Parameters<typeof driveRunSegment>[0]["result"];
}

function params(
  result: Parameters<typeof driveRunSegment>[0]["result"],
  runController = new AbortController(),
  overrides: Partial<Parameters<typeof driveRunSegment>[0]> = {},
) {
  return {
    result,
    runController,
    instanceId: "inst_1",
    conversationId: "conv_1",
    claimedAt,
    previousClaimedAt: null,
    streamId: "stream_1",
    assistantMessageId: "msg_1",
    canResume: true,
    closeMcp: () => Promise.resolve(),
    segment: 3,
    invocationStartedAt: Date.now(),
    ...overrides,
  };
}

const step = { type: "finish-step" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  for (const fn of [
    mocks.messageUpdateMany,
    mocks.messageDeleteMany,
    mocks.messageUpdate,
    mocks.clearRunAbortRequest,
    mocks.clearStreamingMessage,
    mocks.markRunEnded,
    mocks.settleLastRequest,
  ]) {
    fn.mockResolvedValue(undefined);
  }
  mocks.isRunAbortRequested.mockResolvedValue(false);
  mocks.isRunStopMarked.mockResolvedValue(false);
  mocks.messageFindUnique.mockResolvedValue({
    content: [{ type: "text", text: "rows 1-20 done" }],
  });
  mocks.conversationFindUnique.mockResolvedValue({
    activeRunStartedAt: claimedAt,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("driveRunSegment", () => {
  it("releases the run when the model finished on its own", async () => {
    await driveRunSegment(
      params(fakeResult([step, { type: "finish", finishReason: "stop" }])),
    );

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  // "Don't save this" may be in there, and nothing may be written here again.
  it("takes in what was added and never answered, once the run is over", async () => {
    await driveRunSegment(
      params(fakeResult([step, { type: "finish", finishReason: "stop" }])),
    );
    expect(mocks.settleLastRequest).toHaveBeenCalledWith(
      "conv_1",
      expect.any(Date),
    );
    expect(mocks.settleLastRequest.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.markRunEnded.mock.invocationCallOrder[0]!,
    );

    mocks.settleLastRequest.mockClear();
    const stopped = new AbortController();
    setTimeout(() => stopped.abort(), 10);
    await driveRunSegment(
      params(fakeResult([step], { hangUntil: stopped.signal }), stopped),
    );
    expect(mocks.settleLastRequest).toHaveBeenCalledTimes(1);
  });

  it("hands a budget-cut run to the next segment and keeps the claim", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
    const controller = new AbortController();

    await driveRunSegment(
      params(
        fakeResult([
          step,
          step,
          { type: "finish", finishReason: "tool-calls" },
        ]),
        controller,
      ),
    );

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.test/api/chat/continue");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer cron-secret",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      conversationId: "conv_1",
      instanceId: "inst_1",
      claimedAt: claimedAt.toISOString(),
      segment: 4,
    });
    expect(mocks.releaseLocalController).toHaveBeenCalledWith(
      "conv_1",
      controller,
    );
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
    // The next segment answers what was added.
    expect(mocks.settleLastRequest).not.toHaveBeenCalled();
  });

  it("pauses with a visible notice when the handoff fails", async () => {
    mocks.fetch.mockRejectedValue(new Error("network down"));

    await driveRunSegment(
      params(
        fakeResult([step, { type: "finish", finishReason: "tool-calls" }]),
      ),
    );

    expect(mocks.messageUpdate).toHaveBeenCalledWith({
      where: { id: "msg_1" },
      data: {
        content: [
          { type: "text", text: "rows 1-20 done" },
          { type: "text", text: SEGMENT_NOTICES.handoffFailed },
        ],
      },
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("treats a timed-out handoff whose claim moved on as handed off", async () => {
    mocks.fetch.mockRejectedValue(new Error("timeout"));
    mocks.conversationFindUnique.mockResolvedValue({
      activeRunStartedAt: new Date("2026-10-21T19:04:00.000Z"),
    });

    await driveRunSegment(
      params(
        fakeResult([step, { type: "finish", finishReason: "tool-calls" }]),
      ),
    );

    expect(mocks.messageUpdate).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
  });

  it("does not continue when a stop landed after the last poll", async () => {
    // Redis is off in this suite: the stop arrives as the DB claim marker.
    mocks.isRunStopMarked.mockResolvedValue(true);

    await driveRunSegment(
      params(
        fakeResult([step, { type: "finish", finishReason: "tool-calls" }]),
      ),
    );

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("never continues a run the user stopped", async () => {
    const controller = new AbortController();
    const result = fakeResult([step], { hangUntil: controller.signal });
    setTimeout(() => controller.abort(), 10);

    await driveRunSegment(params(result, controller));

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("cuts a step still running at the hard deadline, then continues", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));
    const controller = new AbortController();
    const result = fakeResult(
      [
        step,
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "SHEETS_UPDATE",
          input: { row: 21 },
        },
      ],
      { hangUntil: controller.signal },
    );

    // Started long enough ago that the hard deadline is already due.
    await driveRunSegment(
      params(result, controller, { invocationStartedAt: Date.now() - 600_000 }),
    );

    expect(controller.signal.aborted).toBe(true);
    // The interrupted call is checkpointed as finished-with-an-error, so the
    // next segment sees it and the chat doesn't show it running forever.
    expect(mocks.messageUpdateMany).toHaveBeenCalledWith({
      where: { id: "msg_1", content: { equals: [] } },
      data: {
        content: [
          expect.objectContaining({
            toolCallId: "call_1",
            state: "output-error",
            errorText: expect.stringContaining("Interrupted") as string,
          }),
        ],
      },
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
  });

  it("aborts a run whose claim another instance marked as stopped", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const result = fakeResult([step], { hangUntil: controller.signal });
    mocks.isRunStopMarked.mockResolvedValue(true);

    const driving = driveRunSegment(params(result, controller));
    await vi.advanceTimersByTimeAsync(2_000);
    await driving;
    vi.useRealTimers();

    expect(controller.signal.aborted).toBe(true);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("releases its stop marker when a stop beat the handoff", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 409 }));

    await driveRunSegment(
      params(
        fakeResult([step, { type: "finish", finishReason: "tool-calls" }]),
      ),
    );

    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("keeps going after a failed tool call when the budget cuts the run", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await driveRunSegment(
      params(
        fakeResult([
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "COMPOSIO_REMOTE_WORKBENCH",
            input: { code: "sleep(270)" },
          },
          {
            type: "tool-error",
            toolCallId: "call_1",
            toolName: "COMPOSIO_REMOTE_WORKBENCH",
            error: new Error("Execution timed out after 180s"),
          },
          step,
          { type: "finish", finishReason: "tool-calls" },
        ]),
      ),
    );

    // A tool failure is the model's to handle, not a run failure: the
    // budget-cut run still hands off to the next segment.
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
  });

  // What the row ends up holding after a run failed.
  function savedContent(): Part[] {
    const call = mocks.messageUpdateMany.mock.calls.at(-1)?.[0] as {
      where: unknown;
      data: { content: Part[] };
    };
    // Not only an empty row: onFinish may have filled it with the steps that
    // did finish.
    expect(call.where).toEqual({ id: "msg_1" });
    return call.data.content;
  }

  it("keeps the text already written when the provider drops out", async () => {
    await driveRunSegment(
      params(
        fakeResult([
          { type: "text-start" },
          { type: "text-delta", text: "The first half" },
          { type: "error", error: new Error("socket hang up") },
        ]),
      ),
    );

    expect(savedContent()).toEqual([
      { type: "text", text: "The first half" },
      {
        type: "text",
        text: "\n\nThe reply was cut off here. Something went wrong. Please try again.",
      },
    ]);
    expect(mocks.markRunEnded).toHaveBeenCalledWith("conv_1", claimedAt);
  });

  it("leaves a reply alone that got to its end past a bad chunk", async () => {
    await driveRunSegment(
      params(
        fakeResult([
          { type: "text-start" },
          { type: "text-delta", text: "All of it" },
          { type: "error", error: new Error("unreadable chunk") },
          step,
          { type: "finish", finishReason: "stop" },
        ]),
      ),
    );

    // onFinish saved it: only a row that is still empty may be written.
    expect(mocks.messageUpdateMany.mock.calls.at(-1)?.[0]).toMatchObject({
      where: { content: { equals: [] } },
    });
  });

  it("says so under a tool that had finished before the failure", async () => {
    await driveRunSegment(
      params(
        fakeResult([
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "schedule",
            input: { action: "create" },
          },
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "schedule",
            output: { created: true },
          },
          step,
          { type: "error", error: new Error("socket hang up") },
        ]),
      ),
    );

    expect(savedContent()).toEqual([
      expect.objectContaining({
        toolCallId: "call_1",
        state: "output-available",
        output: { created: true },
      }),
      { type: "text", text: "Something went wrong. Please try again." },
    ]);
  });

  it("marks a request the provider refused", async () => {
    await driveRunSegment(
      params(
        fakeResult([
          {
            type: "error",
            error: new APICallError({
              message: "Bad Request",
              url: "https://ai.test",
              requestBodyValues: {},
              statusCode: 400,
              responseBody: '{"error":{"message":"No image input"}}',
            }),
          },
        ]),
      ),
    );

    expect(savedContent()).toEqual([
      { type: "text", text: "No image input", refused: true },
    ]);
  });
});
