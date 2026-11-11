import type { DynamicToolUIPart } from "ai";
import { describe, expect, it } from "vitest";
import { getCreatedDraftIds } from "./schema";

function call(
  toolName: string,
  input: object,
  output: object,
  state: "output-available" | "input-available" = "output-available",
): DynamicToolUIPart {
  return state === "output-available"
    ? {
        type: "dynamic-tool",
        toolName,
        toolCallId: "call_1",
        state,
        input,
        output,
      }
    : { type: "dynamic-tool", toolName, toolCallId: "call_1", state, input };
}

const draft = {
  response_data: {
    id: "r-5123",
    message: { id: "feed01", threadId: "thread-9" },
  },
};

describe("getCreatedDraftIds", () => {
  it("reads the draft id from a direct draft call", () => {
    expect(
      getCreatedDraftIds(
        call("GMAIL_CREATE_EMAIL_DRAFT", {}, { successful: true, data: draft }),
      ),
    ).toEqual(["r-5123"]);
  });

  it("reads draft ids from a Tool Router batch, matching slugs by index", () => {
    const input = {
      tools: [
        { tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} },
        { tool_slug: "GMAIL_CREATE_EMAIL_DRAFT", arguments: {} },
        { tool_slug: "GMAIL_CREATE_EMAIL_DRAFT", arguments: {} },
      ],
    };
    expect(
      getCreatedDraftIds(
        call("COMPOSIO_MULTI_EXECUTE_TOOL", input, {
          successful: true,
          data: {
            results: [
              { response: { successful: true, data: { messages: [] } } },
              { response: { successful: true, data: draft } },
              {
                tool_slug: "GMAIL_CREATE_EMAIL_DRAFT",
                response: { successful: false, data: {} },
              },
            ],
          },
        }),
      ),
    ).toEqual(["r-5123"]);
    expect(
      getCreatedDraftIds(
        call("COMPOSIO_MULTI_EXECUTE_TOOL", input, {
          response_data: [
            { successful: true, data: {} },
            { successful: true, data: { id: "r-77" } },
          ],
        }),
      ),
    ).toEqual(["r-77"]);
  });

  it("finds nothing for other tools, running calls, failures or odd ids", () => {
    expect(
      getCreatedDraftIds(
        call("GMAIL_FETCH_EMAILS", {}, { successful: true, data: draft }),
      ),
    ).toEqual([]);
    expect(
      getCreatedDraftIds(
        call("GMAIL_CREATE_EMAIL_DRAFT", {}, {}, "input-available"),
      ),
    ).toEqual([]);
    expect(
      getCreatedDraftIds(
        call(
          "GMAIL_CREATE_EMAIL_DRAFT",
          {},
          { successful: false, data: draft },
        ),
      ),
    ).toEqual([]);
    expect(
      getCreatedDraftIds(
        call(
          "GMAIL_CREATE_EMAIL_DRAFT",
          {},
          { successful: true, data: { id: "../../etc" } },
        ),
      ),
    ).toEqual([]);
  });
});
