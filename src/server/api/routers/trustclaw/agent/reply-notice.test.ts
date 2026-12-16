import { describe, expect, it } from "vitest";
import { withNotice } from "./reply-notice";

const text = (value: string) => ({ type: "text", text: value });
// The chat joins neighbouring text parts with nothing between them.
const shown = (parts: Array<Record<string, unknown>>) =>
  parts
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");

describe("withNotice", () => {
  it("starts its own paragraph under the reply", () => {
    expect(shown(withNotice([text("Half a sen")], "Cut off."))).toBe(
      "Half a sen\n\nCut off.",
    );
  });

  it("closes a code block the reply broke off in", () => {
    expect(shown(withNotice([text("Run:\n```sh\nnpm i")], "Cut off."))).toBe(
      "Run:\n```sh\nnpm i\n```\n\nCut off.",
    );
  });

  it("leaves a finished code block alone", () => {
    expect(
      shown(withNotice([text("```sh\nnpm i\n```\nthen")], "Cut off.")),
    ).toBe("```sh\nnpm i\n```\nthen\n\nCut off.");
  });

  it("stands alone after a tool call or nothing", () => {
    const tool = { type: "dynamic-tool", toolCallId: "call_1" };
    expect(withNotice([tool], "Cut off.")).toEqual([tool, text("Cut off.")]);
    expect(withNotice([], "Cut off.")).toEqual([text("Cut off.")]);
  });
});
