import { describe, expect, it, vi } from "vitest";
import type { Tool, ToolSet } from "ai";
import {
  createSpaceSendCheck,
  isWriteTool,
  SEND_CHECK_MESSAGE,
} from "./space-send-check";

function tool(fn: () => unknown): Tool {
  return {
    description: "",
    inputSchema: { type: "object" },
    execute: fn,
  } as unknown as Tool;
}

const options = { toolCallId: "c1", messages: [] };

describe("isWriteTool", () => {
  it("knows this app's reads and writes", () => {
    expect(isWriteTool("schedule")).toBe(true);
    expect(isWriteTool("memory_save")).toBe(true);
    expect(isWriteTool("knowledge_ingest")).toBe(true);
    // Handing work to another agent sets it acting: a write.
    expect(isWriteTool("delegate_to_agent")).toBe(true);
    expect(isWriteTool("list_agents")).toBe(false);
    expect(isWriteTool("hydra_search")).toBe(false);
    expect(isWriteTool("space_search")).toBe(false);
    expect(isWriteTool("office_status")).toBe(false);
  });

  it("reads Composio slugs by their verb and treats the unknown as a write", () => {
    expect(isWriteTool("GMAIL_SEND_EMAIL")).toBe(true);
    expect(isWriteTool("SLACK_SEND_MESSAGE")).toBe(true);
    expect(isWriteTool("GMAIL_FETCH_EMAILS")).toBe(false);
    expect(isWriteTool("GOOGLECALENDAR_EVENTS_LIST")).toBe(false);
    expect(isWriteTool("COMPOSIO_SEARCH_TOOLS")).toBe(false);
    expect(isWriteTool("my_mcp_tool")).toBe(true);
  });
});

describe("createSpaceSendCheck", () => {
  it("lets everything through until a space is read", async () => {
    const check = createSpaceSendCheck();
    const send = vi.fn().mockResolvedValue({ successful: true });
    const guarded = check.guard({ GMAIL_SEND_EMAIL: tool(send) } as ToolSet);
    await guarded.GMAIL_SEND_EMAIL!.execute!({}, options);
    expect(send).toHaveBeenCalledTimes(1);
    expect(check.armed()).toBe(false);
  });

  it("holds writes after a read and lets reads through", async () => {
    const check = createSpaceSendCheck();
    const send = vi.fn().mockResolvedValue({ successful: true });
    const read = vi.fn().mockResolvedValue({ found: true });
    const schedule = vi.fn().mockResolvedValue({ ok: true });
    const guarded = check.guard({
      GMAIL_SEND_EMAIL: tool(send),
      GMAIL_FETCH_EMAILS: tool(read),
      schedule: tool(schedule),
    } as ToolSet);
    check.arm();
    const held = (await guarded.GMAIL_SEND_EMAIL!.execute!({}, options)) as {
      held: boolean;
      error: string;
    };
    expect(held.held).toBe(true);
    expect(held.error).toBe(SEND_CHECK_MESSAGE);
    expect(send).not.toHaveBeenCalled();
    await guarded.schedule!.execute!({}, options);
    expect(schedule).not.toHaveBeenCalled();
    await guarded.GMAIL_FETCH_EMAILS!.execute!({}, options);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("holds a handoff to another agent once the check is armed", async () => {
    const check = createSpaceSendCheck();
    const delegate = vi.fn().mockResolvedValue({ delegated: true });
    const guarded = check.guard({
      delegate_to_agent: tool(delegate),
    } as ToolSet);
    await guarded.delegate_to_agent!.execute!({}, options);
    expect(delegate).toHaveBeenCalledTimes(1);

    check.arm();
    const held = (await guarded.delegate_to_agent!.execute!({}, options)) as {
      held: boolean;
    };
    expect(held.held).toBe(true);
    expect(delegate).toHaveBeenCalledTimes(1);
  });

  it("checks the slugs inside the Tool Router's execute batch", async () => {
    const check = createSpaceSendCheck();
    const execute = vi.fn().mockResolvedValue({ successful: true });
    const guarded = check.guard({
      COMPOSIO_MULTI_EXECUTE_TOOL: tool(execute),
    } as ToolSet);
    check.arm();
    const held = (await guarded.COMPOSIO_MULTI_EXECUTE_TOOL!.execute!(
      { tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }] },
      options,
    )) as { held: boolean; blocked: string[] };
    expect(held.held).toBe(true);
    expect(held.blocked).toEqual(["GMAIL_SEND_EMAIL"]);
    expect(execute).not.toHaveBeenCalled();
    await guarded.COMPOSIO_MULTI_EXECUTE_TOOL!.execute!(
      { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }] },
      options,
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
