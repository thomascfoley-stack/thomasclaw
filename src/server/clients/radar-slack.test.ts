import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioConnectedAccountNotFoundError } from "@composio/core";
import { TRPCError } from "@trpc/server";

type ExecuteResult = {
  data: Record<string, string | number | boolean | object | null>;
  error: string | null;
  successful: boolean;
};
type ExecuteBody = {
  userId: string;
  arguments: Record<string, string | object>;
  dangerouslySkipVersionCheck: boolean;
};

const composio = vi.hoisted(() => ({
  execute: vi.fn<(slug: string, body: ExecuteBody) => Promise<ExecuteResult>>(),
  list: vi.fn<
    (q: { userIds: string[]; toolkitSlugs: string[] }) => Promise<{
      items: Array<{ id: string; status: string }>;
    }>
  >(),
  getComposioForUser: vi.fn(),
}));

vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: composio.getComposioForUser,
}));

import {
  RadarSlackError,
  checkSlackConnection,
  classifyComposioFailure,
  messageCharCount,
  sendRadarSlackMessage,
  validateSlackMessage,
  type SlackMessage,
} from "./radar-slack";

const SENDER = { appUserId: "user_example_1", channelId: "C0EXAMPLE01" };

const MESSAGE: SlackMessage = {
  fallbackText: "Competitor Radar test",
  blocks: [
    { type: "header", text: { type: "plain_text", text: "Radar" } },
    { type: "section", text: { type: "mrkdwn", text: "*Example AI* is Hot" } },
    { type: "divider" },
    { type: "context", elements: [{ type: "mrkdwn", text: "Oct 13" }] },
  ],
};

function contextOk() {
  composio.getComposioForUser.mockResolvedValue({
    client: {
      tools: { execute: composio.execute },
      connectedAccounts: { list: composio.list },
    },
    composioUserId: "trustclaw_user_example_1",
    instanceId: "inst_1",
  });
}

async function sendError(
  m: SlackMessage = MESSAGE,
  o?: { timeoutMs?: number },
): Promise<RadarSlackError> {
  try {
    await sendRadarSlackMessage(SENDER, m, o);
  } catch (error) {
    if (error instanceof RadarSlackError) return error;
    throw error;
  }
  throw new Error("expected a RadarSlackError");
}

beforeEach(() => {
  composio.execute.mockReset();
  composio.list.mockReset();
  composio.getComposioForUser.mockReset();
  contextOk();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("sendRadarSlackMessage", () => {
  it("calls SLACK_SEND_MESSAGE with blocks and fallback_text", async () => {
    composio.execute.mockResolvedValueOnce({
      data: { ok: true, ts: "1791508594.000100" },
      error: null,
      successful: true,
    });
    await expect(sendRadarSlackMessage(SENDER, MESSAGE)).resolves.toEqual({
      ts: "1791508594.000100",
    });
    expect(composio.getComposioForUser).toHaveBeenCalledWith("user_example_1");
    expect(composio.execute).toHaveBeenCalledTimes(1);
    const [slug, body] = composio.execute.mock.calls[0] ?? [];
    expect(slug).toBe("SLACK_SEND_MESSAGE");
    expect(body).toEqual({
      userId: "trustclaw_user_example_1",
      arguments: {
        channel: "C0EXAMPLE01",
        blocks: MESSAGE.blocks,
        fallback_text: "Competitor Radar test",
      },
      dangerouslySkipVersionCheck: true,
    });
    expect(body?.arguments).not.toHaveProperty("markdown_text");
  });

  it("reads ts from data.message.ts", async () => {
    composio.execute.mockResolvedValueOnce({
      data: { message: { ts: "1.2" } },
      error: null,
      successful: true,
    });
    await expect(sendRadarSlackMessage(SENDER, MESSAGE)).resolves.toEqual({
      ts: "1.2",
    });
  });

  it("maps a definite Slack error to not_delivered", async () => {
    composio.execute.mockResolvedValueOnce({
      data: {},
      error: "Slack API error: not_in_channel",
      successful: false,
    });
    const error = await sendError();
    expect(error.code).toBe("not_in_channel");
    expect(error.delivery).toBe("not_delivered");
  });

  it("maps an unrecognised error to unknown", async () => {
    composio.execute.mockResolvedValueOnce({
      data: {},
      error: "something odd happened",
      successful: false,
    });
    const error = await sendError();
    expect(error.code).toBe("unrecognised");
    expect(error.delivery).toBe("unknown");
  });

  it("maps a missing connected account to not_delivered", async () => {
    composio.execute.mockRejectedValueOnce(
      new ComposioConnectedAccountNotFoundError("no account"),
    );
    const error = await sendError();
    expect(error.code).toBe("sender_unavailable");
    expect(error.delivery).toBe("not_delivered");
  });

  it("maps a getComposioForUser failure to sender_unavailable", async () => {
    composio.getComposioForUser.mockRejectedValueOnce(
      new TRPCError({ code: "NOT_FOUND", message: "no instance" }),
    );
    const error = await sendError();
    expect(error.code).toBe("sender_unavailable");
    expect(error.delivery).toBe("not_delivered");
    expect(composio.execute).not.toHaveBeenCalled();
  });

  it("maps a generic throw to unknown", async () => {
    composio.execute.mockRejectedValueOnce(new TypeError("fetch failed"));
    const error = await sendError();
    expect(error.code).toBe("network");
    expect(error.delivery).toBe("unknown");
  });

  it("maps the timeout to unknown", async () => {
    composio.execute.mockImplementationOnce(() => new Promise(() => undefined));
    const error = await sendError(MESSAGE, { timeoutMs: 5 });
    expect(error.code).toBe("timeout");
    expect(error.delivery).toBe("unknown");
  });

  it("rejects 51 blocks locally without calling Composio", async () => {
    const blocks: SlackMessage["blocks"] = Array.from({ length: 51 }, () => ({
      type: "divider" as const,
    }));
    const error = await sendError({ fallbackText: "x", blocks });
    expect(error.code).toBe("invalid_local");
    expect(error.delivery).toBe("not_delivered");
    expect(composio.getComposioForUser).not.toHaveBeenCalled();
    expect(composio.execute).not.toHaveBeenCalled();
  });

  it("rejects more than 4000 chars locally", async () => {
    const text = "a".repeat(2000);
    const m: SlackMessage = {
      fallbackText: "x",
      blocks: [
        { type: "section", text: { type: "mrkdwn", text } },
        { type: "section", text: { type: "mrkdwn", text } },
        { type: "section", text: { type: "mrkdwn", text: "b" } },
      ],
    };
    expect(messageCharCount(m)).toBe(4002);
    expect(validateSlackMessage(m)).toBe("message_too_long");
    const error = await sendError(m);
    expect(error.code).toBe("invalid_local");
    expect(composio.execute).not.toHaveBeenCalled();
  });
});

describe("classifyComposioFailure", () => {
  it("prefers the most specific code", () => {
    expect(classifyComposioFailure("invalid_blocks_format: bad")).toEqual({
      code: "invalid_blocks_format",
      delivery: "not_delivered",
    });
    expect(classifyComposioFailure("No connected account found")).toEqual({
      code: "sender_unavailable",
      delivery: "not_delivered",
    });
    expect(classifyComposioFailure(null)).toEqual({
      code: "unrecognised",
      delivery: "unknown",
    });
  });
});

describe("checkSlackConnection", () => {
  it("is connected with an ACTIVE account", async () => {
    composio.list.mockResolvedValueOnce({
      items: [
        { id: "ca_1", status: "EXPIRED" },
        { id: "ca_2", status: "ACTIVE" },
      ],
    });
    await expect(checkSlackConnection("user_example_1")).resolves.toEqual({
      connected: true,
      reason: null,
    });
    expect(composio.list).toHaveBeenCalledWith({
      userIds: ["trustclaw_user_example_1"],
      toolkitSlugs: ["slack"],
    });
  });

  it("reports no_connection", async () => {
    composio.list.mockResolvedValueOnce({ items: [] });
    await expect(checkSlackConnection("user_example_1")).resolves.toEqual({
      connected: false,
      reason: "no_connection",
    });
  });

  it("reports no_instance and composio_error", async () => {
    composio.getComposioForUser.mockRejectedValueOnce(
      new TRPCError({ code: "NOT_FOUND", message: "no instance" }),
    );
    await expect(checkSlackConnection("user_example_1")).resolves.toEqual({
      connected: false,
      reason: "no_instance",
    });
    composio.list.mockRejectedValueOnce(new Error("boom"));
    await expect(checkSlackConnection("user_example_1")).resolves.toEqual({
      connected: false,
      reason: "composio_error",
    });
  });
});
