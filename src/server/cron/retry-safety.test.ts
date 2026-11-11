import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));
import { partsMayHaveChanged } from "./retry-safety";

const tool = (
  toolName: string,
  input: object = {},
  state = "output-available",
) => ({
  type: "dynamic-tool",
  toolCallId: `call_${toolName}`,
  toolName,
  state,
  input,
  output: {},
});

describe("partsMayHaveChanged", () => {
  it("is false for text and reads only", () => {
    expect(
      partsMayHaveChanged([
        { type: "text", text: "Checked." },
        tool("memory_search"),
        tool("COMPOSIO_SEARCH_TOOLS"),
        tool("COMPOSIO_MULTI_EXECUTE_TOOL", {
          tools: [{ tool_slug: "GMAIL_FETCH_EMAILS" }],
        }),
      ]),
    ).toBe(false);
  });

  it("is true once a batch sends anything", () => {
    expect(
      partsMayHaveChanged([
        tool("COMPOSIO_MULTI_EXECUTE_TOOL", {
          tools: [
            { tool_slug: "GMAIL_FETCH_EMAILS" },
            { tool_slug: "GMAIL_SEND_EMAIL" },
          ],
        }),
      ]),
    ).toBe(true);
  });

  it("counts a batch it can't read, and a write that was interrupted", () => {
    expect(partsMayHaveChanged([tool("COMPOSIO_MULTI_EXECUTE_TOOL")])).toBe(
      true,
    );
    expect(partsMayHaveChanged([tool("memory_save", {}, "output-error")])).toBe(
      true,
    );
  });

  it("is false for anything that isn't a parts list", () => {
    expect(partsMayHaveChanged("plain text")).toBe(false);
    expect(partsMayHaveChanged(null)).toBe(false);
  });
});
