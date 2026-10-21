import { describe, expect, it, vi } from "vitest";
import { zodSchema, type Tool, type ToolSet } from "ai";
import { z } from "zod";
import {
  ASSISTANT_POLICY_MESSAGE,
  checkExecuteInput,
  collectToolSlugs,
  guardAssistantTools,
  isAssistantAllowedSlug,
} from "./policy";

describe("isAssistantAllowedSlug", () => {
  it("allows reads and the one Gmail draft write", () => {
    for (const slug of [
      "GMAIL_FETCH_EMAILS",
      "GMAIL_CREATE_EMAIL_DRAFT",
      "GOOGLECALENDAR_EVENTS_LIST",
      "SLACK_FETCH_CONVERSATION_HISTORY",
      "GOOGLEDRIVE_FIND_FILE",
      "GOOGLEDRIVE_DOWNLOAD_FILE",
      "gmail_list_threads",
    ]) {
      expect(isAssistantAllowedSlug(slug), slug).toBe(true);
    }
  });

  it("denies sends, writes, deletes and anything unrecognised", () => {
    for (const slug of [
      "GMAIL_SEND_EMAIL",
      "GMAIL_REPLY_TO_THREAD",
      "GMAIL_DELETE_DRAFT",
      "GMAIL_MOVE_TO_TRASH",
      "SLACK_SEND_MESSAGE",
      "GOOGLECALENDAR_CREATE_EVENT",
      "GOOGLECALENDAR_UPDATE_EVENT",
      "GOOGLEDRIVE_UPLOAD_FILE",
      "GITHUB_CREATE_ISSUE",
      "STRIPE_CREATE_PAYMENT_LINK",
      "SOMETHING_UNUSUAL",
      "",
    ]) {
      expect(isAssistantAllowedSlug(slug), slug).toBe(false);
    }
  });
});

describe("collectToolSlugs / checkExecuteInput", () => {
  it("finds slugs however the batch is nested", () => {
    const input = {
      thought: "read mail",
      tools: [
        { tool_slug: "GMAIL_FETCH_EMAILS", arguments: { query: "x" } },
        { toolSlug: "GMAIL_SEND_EMAIL", arguments: {} },
      ],
      nested: { deeper: { slug: "SLACK_SEND_MESSAGE" } },
    };
    expect(collectToolSlugs(input).sort()).toEqual([
      "GMAIL_FETCH_EMAILS",
      "GMAIL_SEND_EMAIL",
      "SLACK_SEND_MESSAGE",
    ]);
    expect(checkExecuteInput(input)).toEqual({
      allowed: false,
      blocked: ["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE"],
    });
  });

  it("fails closed when no slug can be found", () => {
    expect(checkExecuteInput({ thought: "hmm" }).allowed).toBe(false);
  });

  it("ignores slug-like values under other keys", () => {
    expect(
      collectToolSlugs({ arguments: { subject: "GMAIL_SEND_EMAIL" } }),
    ).toEqual([]);
  });
});

type Execute = (
  input: object,
  options: Parameters<NonNullable<Tool["execute"]>>[1],
) => Promise<object>;

function stub(description: string, execute = vi.fn()): Tool {
  return {
    description,
    inputSchema: zodSchema(z.object({}).passthrough()),
    execute,
  };
}

describe("guardAssistantTools", () => {
  const execute = vi.fn(async () => ({ successful: true }));
  const tools: ToolSet = {
    COMPOSIO_SEARCH_TOOLS: stub("search"),
    COMPOSIO_MANAGE_CONNECTIONS: stub("connect"),
    COMPOSIO_WAIT_FOR_CONNECTIONS: stub("wait"),
    COMPOSIO_REMOTE_WORKBENCH: stub("python"),
    COMPOSIO_REMOTE_BASH_TOOL: stub("bash"),
    COMPOSIO_MULTI_EXECUTE_TOOL: stub("run", execute),
    GMAIL_FETCH_EMAILS: stub("direct read"),
    GMAIL_SEND_EMAIL: stub("direct send"),
  };
  const guarded = guardAssistantTools(tools);
  const run = guarded.COMPOSIO_MULTI_EXECUTE_TOOL!.execute as Execute;

  it("drops connection management, the sandbox, the shell and direct writes", () => {
    expect(Object.keys(guarded).sort()).toEqual([
      "COMPOSIO_MULTI_EXECUTE_TOOL",
      "COMPOSIO_SEARCH_TOOLS",
      "GMAIL_FETCH_EMAILS",
    ]);
  });

  it("blocks an execute batch containing a write without calling the provider", async () => {
    const result = await run(
      {
        tools: [
          { tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} },
          { tool_slug: "GMAIL_SEND_EMAIL", arguments: {} },
        ],
      },
      { toolCallId: "call_1", messages: [] },
    );
    expect(result).toEqual({
      successful: false,
      blocked: ["GMAIL_SEND_EMAIL"],
      error: ASSISTANT_POLICY_MESSAGE,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes an all-read batch through", async () => {
    const result = await run(
      { tools: [{ tool_slug: "GMAIL_CREATE_EMAIL_DRAFT", arguments: {} }] },
      { toolCallId: "call_2", messages: [] },
    );
    expect(result).toEqual({ successful: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
