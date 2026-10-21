import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { CRON_SECRET: "cron-secret" },
  prepareAgentRun: vi.fn(),
  generateSegment: vi.fn(),
  sendWhatsAppReply: vi.fn(),
  sendWhatsAppText: vi.fn(),
  showWhatsAppTyping: vi.fn(),
  getWhatsAppActive: vi.fn(),
  isWhatsAppContinuationClaimed: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/self-url", () => ({
  selfUrl: (path: string) => `https://prod.example${path}`,
}));
vi.mock("~/server/clients/whatsapp", () => ({
  sendWhatsAppReply: mocks.sendWhatsAppReply,
  sendWhatsAppText: mocks.sendWhatsAppText,
  showWhatsAppTyping: mocks.showWhatsAppTyping,
}));
vi.mock("~/server/api/routers/trustclaw/agent/setup", () => ({
  prepareAgentRun: mocks.prepareAgentRun,
}));
vi.mock("~/server/api/routers/trustclaw/agent/generate-segment", () => ({
  generateSegment: mocks.generateSegment,
}));
vi.mock("~/server/clients/redis", () => ({
  getWhatsAppActive: mocks.getWhatsAppActive,
  isWhatsAppContinuationClaimed: mocks.isWhatsAppContinuationClaimed,
}));

import {
  CONTINUE_PROMPT,
  SEGMENT_NOTICES,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  decideWhatsAppSegmentAction,
  runWhatsAppSegment,
} from "./whatsapp-segment";

const base = {
  instanceId: "inst_1",
  waId: "447700900123",
  messageId: "wamid.1",
  text: "Research all 109 rows",
  segment: 1,
  conversationId: null,
  sentText: false,
  invocationStartedAt: Date.now(),
};

function outcome(
  end: { kind: "done" | "continue" | "cap" | "stalled" | "noHistory" },
  overrides: Partial<{
    text: string;
    stopped: boolean;
    errorMessage: string | null;
  }> = {},
) {
  return {
    end,
    text: "Here's the report.",
    inputTokens: 1,
    outputTokens: 1,
    stopped: false,
    errorMessage: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.prepareAgentRun.mockResolvedValue({
    status: "ready",
    result: {
      agent: {},
      messages: [],
      conversationId: "conv_assistant",
      closeMcp: () => Promise.resolve(),
      assistantMessageId: "msg_1",
      canResume: true,
    },
  });
});

describe("decideWhatsAppSegmentAction", () => {
  it("sends the final text once, unless steps already sent it", () => {
    expect(
      decideWhatsAppSegmentAction(outcome({ kind: "done" }), false),
    ).toEqual({
      kind: "finish",
      reply: "Here's the report.",
    });
    expect(
      decideWhatsAppSegmentAction(outcome({ kind: "done" }), true),
    ).toEqual({
      kind: "finish",
      reply: null,
    });
  });

  it("stays silent for a superseded run", () => {
    expect(
      decideWhatsAppSegmentAction(
        outcome({ kind: "done" }, { stopped: true }),
        false,
      ),
    ).toEqual({ kind: "superseded" });
  });

  it("pauses with the shared notice when the chain is out of segments", () => {
    expect(
      decideWhatsAppSegmentAction(outcome({ kind: "cap" }), false),
    ).toEqual({
      kind: "pause",
      notice: SEGMENT_NOTICES.cap,
    });
  });
});

describe("runWhatsAppSegment", () => {
  it("runs in the Assistant thread as a whatsapp message and replies", async () => {
    mocks.generateSegment.mockResolvedValue(outcome({ kind: "done" }));

    await runWhatsAppSegment(base);

    expect(mocks.prepareAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "whatsapp",
        dedicatedConversationKind: "assistant",
        userMessage: "Research all 109 rows",
      }),
    );
    expect(mocks.sendWhatsAppReply).toHaveBeenCalledWith(
      "447700900123",
      "Here's the report.",
      "https://prod.example/dashboard/assistant",
    );
  });

  it("hands a budget-cut run to the continue route on the production domain", async () => {
    mocks.generateSegment.mockResolvedValue(outcome({ kind: "continue" }));
    mocks.fetch.mockResolvedValue(new Response(null, { status: 202 }));

    await runWhatsAppSegment(base);

    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://prod.example/api/channels/whatsapp/continue");
    expect(init.headers).toMatchObject({ Authorization: "Bearer cron-secret" });
    expect(JSON.parse(init.body as string)).toMatchObject({
      messageId: "wamid.1",
      conversationId: "conv_assistant",
      segment: 2,
    });
    expect(mocks.sendWhatsAppText).not.toHaveBeenCalled();
  });

  it("resumes later segments from the persisted transcript", async () => {
    mocks.generateSegment.mockResolvedValue(outcome({ kind: "done" }));

    await runWhatsAppSegment({
      ...base,
      segment: 2,
      conversationId: "conv_assistant",
    });

    expect(mocks.prepareAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessage: CONTINUE_PROMPT,
        userMessageType: "hidden",
        recallQuery: "Research all 109 rows",
        conversationId: "conv_assistant",
      }),
    );
  });

  it("tells the user when a handoff never landed", async () => {
    mocks.generateSegment.mockResolvedValue(outcome({ kind: "continue" }));
    mocks.fetch.mockRejectedValue(new Error("timeout"));
    mocks.isWhatsAppContinuationClaimed.mockResolvedValue(false);

    await runWhatsAppSegment(base);

    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      "447700900123",
      SEGMENT_NOTICES.handoffFailed,
    );
  });

  it("reports a failed run to the user", async () => {
    mocks.prepareAgentRun.mockRejectedValue(new Error("boom"));

    await runWhatsAppSegment(base);

    expect(mocks.sendWhatsAppText).toHaveBeenCalledTimes(1);
    expect(mocks.generateSegment).not.toHaveBeenCalled();
  });
});
