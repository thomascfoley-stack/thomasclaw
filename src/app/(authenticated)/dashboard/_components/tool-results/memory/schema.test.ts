import { describe, expect, it } from "vitest";
import type { DynamicToolUIPart } from "ai";
import { parseMemoryResult } from "./schema";

function call(toolName: string, output: object): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName,
    toolCallId: "t1",
    state: "output-available",
    input: {},
    output,
  };
}

describe("parseMemoryResult", () => {
  it("reads a save, with or without an id", () => {
    expect(
      parseMemoryResult(
        call("memory_save", {
          saved: true,
          id: "mem_1",
          content: "Likes tea",
          category: "general",
        }),
      ),
    ).toEqual({
      action: "saved",
      id: "mem_1",
      content: "Likes tea",
      bucket: "general",
    });
    expect(
      parseMemoryResult(
        call("memory_save", {
          saved: true,
          content: "Likes tea",
          category: "general",
        }),
      )?.id,
    ).toBeNull();
  });

  it("reads a delete", () => {
    expect(
      parseMemoryResult(
        call("memory_delete", {
          deleted: true,
          id: "mem_1",
          content: "Likes tea",
          category: "general",
        }),
      )?.action,
    ).toBe("forgotten");
  });

  it("leaves failed calls and other tools to the chip", () => {
    expect(
      parseMemoryResult(
        call("memory_save", {
          saved: false,
          content: "x",
          category: "general",
          error: "down",
        }),
      ),
    ).toBeNull();
    expect(
      parseMemoryResult(call("memory_search", { found: true, memories: [] })),
    ).toBeNull();
  });
});
