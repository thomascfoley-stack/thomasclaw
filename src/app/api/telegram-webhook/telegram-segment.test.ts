import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prepareAgentRun: vi.fn(),
  generateSegment: vi.fn(),
  sendTelegramMessage: vi.fn(),
  sendTelegramMessageChunked: vi.fn(),
  sendChatAction: vi.fn(),
  getTelegramActive: vi.fn(),
  isTelegramContinuationClaimed: vi.fn(),
  publishSelfPost: vi.fn().mockResolvedValue(false),
  fetch: vi.fn(),
}));

vi.mock("~/server/clients/qstash", () => ({
  publishSelfPost: mocks.publishSelfPost,
}));
vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "https://app.test", CRON_SECRET: "cron-secret" },
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/api/routers/trustclaw/agent/generate-segment", () => ({
  generateSegment: mocks.generateSegment,
}));
vi.mock("~/server/clients/telegram", () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
  sendTelegramMessageChunked: mocks.sendTelegramMessageChunked,
  sendChatAction: mocks.sendChatAction,
}));
vi.mock("~/server/api/routers/trustclaw/agent/context/build-context", () => ({
  toPlainRecordSafe: (v: Record<string, unknown>) => v,
}));
vi.mock("~/server/clients/redis", () => ({
  getTelegramActive: mocks.getTelegramActive,
  isTelegramContinuationClaimed: mocks.isTelegramContinuationClaimed,
}));
vi.mock(
  "~/app/(authenticated)/dashboard/_components/tool-results/connections/schema",
  () => ({ parseManageConnectionsResult: () => null }),
);

import {
  decideTelegramSegmentAction,
  runTelegramSegment,
} from "./telegram-segment";
import {
  CONTINUE_PROMPT,
  SEGMENT_NOTICES,
  type SegmentEnd,
} from "~/server/api/routers/trustclaw/agent/run-segments";

function segmentOutcome(
  end: SegmentEnd,
  overrides: { text?: string; stopped?: boolean; errorMessage?: string } = {},
) {
  return {
    end,
    text: overrides.text ?? "All 109 rows are filled.",
    inputTokens: 100,
    outputTokens: 20,
    stopped: overrides.stopped ?? false,
    errorMessage: overrides.errorMessage ?? null,
  };
}

const params = {
  instanceId: "inst_1",
  chatId: "chat_1",
  updateId: 41,
  text: "Research all 109 rows",
  segment: 1,
  conversationId: null,
  sentText: false,
  assistantThread: false,
  invocationStartedAt: Date.now(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.prepareAgentRun.mockResolvedValue({
    status: "ready",
    result: {
      agent: {},
      messages: [],
      conversationId: "conv_tg",
      closeMcp: () => Promise.resolve(),
      assistantMessageId: "msg_1",
      canResume: true,
    },
  });
  mocks.sendTelegramMessage.mockResolvedValue(undefined);
  mocks.sendTelegramMessageChunked.mockResolvedValue(undefined);
  mocks.sendChatAction.mockResolvedValue(undefined);
  mocks.isTelegramContinuationClaimed.mockResolvedValue(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decideTelegramSegmentAction", () => {
  it("replies with the final text when nothing was sent yet", () => {
    expect(
      decideTelegramSegmentAction(segmentOutcome({ kind: "done" }), false),
    ).toEqual({ kind: "finish", reply: "All 109 rows are filled." });
  });

  it("sends nothing more when a segment already sent text", () => {
    expect(
      decideTelegramSegmentAction(segmentOutcome({ kind: "done" }), true),
    ).toEqual({ kind: "finish", reply: null });
  });

  it("falls back to an acknowledgement when the run said nothing", () => {
    expect(
      decideTelegramSegmentAction(
        segmentOutcome({ kind: "done" }, { text: "" }),
        false,
      ),
    ).toEqual({ kind: "finish", reply: "I processed your request." });
  });

  it("holds the reply while the chain continues", () => {
    expect(
      decideTelegramSegmentAction(segmentOutcome({ kind: "continue" }), false),
    ).toEqual({ kind: "continue" });
  });

  it("marks a superseded run before anything else", () => {
    expect(
      decideTelegramSegmentAction(
        segmentOutcome({ kind: "done" }, { stopped: true }),
        false,
      ),
    ).toEqual({ kind: "superseded" });
  });

  it("reports a failed segment", () => {
    expect(
      decideTelegramSegmentAction(
        segmentOutcome({ kind: "done" }, { errorMessage: "Rate limited" }),
        true,
      ),
    ).toEqual({ kind: "error", message: "Rate limited" });
  });

  it.each(["cap", "stalled", "noHistory"] as const)(
    "pauses an unfinished chain with its notice (%s)",
    (kind) => {
      expect(
        decideTelegramSegmentAction(segmentOutcome({ kind }), true),
      ).toEqual({ kind: "pause", notice: SEGMENT_NOTICES[kind] });
    },
  );
});

describe("runTelegramSegment", () => {
  it("sends the closing reply when the run finishes", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runTelegramSegment(params);

    expect(mocks.sendTelegramMessageChunked).toHaveBeenCalledWith(
      "chat_1",
      "All 109 rows are filled.",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("hands a budget-cut run to the continue route without replying", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runTelegramSegment(params);

    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.test/api/telegram-webhook/continue");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer cron-secret",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      instanceId: "inst_1",
      chatId: "chat_1",
      updateId: 41,
      text: "Research all 109 rows",
      conversationId: "conv_tg",
      sentText: false,
      segment: 2,
    });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(mocks.sendTelegramMessageChunked).not.toHaveBeenCalled();
  });

  it("marks the truncation when a newer message took over at the handoff", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(Response.json({ continued: false }));

    await runTelegramSegment(params);

    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith("chat_1", "-");
  });

  it("stays quiet when a timed-out handoff still claimed the segment", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockRejectedValue(new Error("timeout"));
    mocks.isTelegramContinuationClaimed.mockResolvedValue(true);

    await runTelegramSegment(params);

    expect(mocks.isTelegramContinuationClaimed).toHaveBeenCalledWith(41, 2);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it("tells the user when the handoff failed", async () => {
    mocks.generateSegment.mockResolvedValue(
      segmentOutcome({ kind: "continue" }),
    );
    mocks.fetch.mockResolvedValue(new Response(null, { status: 500 }));

    await runTelegramSegment(params);

    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(
      "chat_1",
      SEGMENT_NOTICES.handoffFailed,
    );
  });

  it("resumes a later segment from the persisted transcript", async () => {
    mocks.generateSegment.mockResolvedValue(segmentOutcome({ kind: "done" }));

    await runTelegramSegment({
      ...params,
      segment: 3,
      conversationId: "conv_tg",
      sentText: true,
    });

    expect(mocks.prepareAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessage: CONTINUE_PROMPT,
        userMessageType: "hidden",
        recallQuery: "Research all 109 rows",
        conversationId: "conv_tg",
        source: "telegram",
      }),
    );
    expect(mocks.generateSegment).toHaveBeenCalledWith(
      expect.objectContaining({ segment: 3 }),
    );
    // Earlier segments already sent text: no duplicate closing reply.
    expect(mocks.sendTelegramMessageChunked).not.toHaveBeenCalled();
  });

  it("reports a setup failure to the chat", async () => {
    mocks.prepareAgentRun.mockRejectedValue(new Error("boom"));

    await runTelegramSegment(params);

    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(
      "chat_1",
      expect.any(String),
    );
    expect(mocks.generateSegment).not.toHaveBeenCalled();
  });
});
