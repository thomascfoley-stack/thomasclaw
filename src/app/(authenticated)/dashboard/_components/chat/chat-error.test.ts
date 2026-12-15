import { describe, expect, it } from "vitest";
import { chatErrorNotice } from "./chat-error";

describe("chatErrorNotice", () => {
  it("passes on what the server said, and points at Settings for a missing key", () => {
    expect(
      chatErrorNotice(
        new Error(
          "Add your Claude key in Settings to start chatting, or pick a model you have a key for.",
        ),
      ),
    ).toEqual({
      text: "Add your Claude key in Settings to start chatting, or pick a model you have a key for.",
      fixInSettings: true,
    });
    expect(
      chatErrorNotice(new Error("Rate limit exceeded. Please wait a moment.")),
    ).toEqual({
      text: "Rate limit exceeded. Please wait a moment.",
      fixInSettings: false,
    });
  });

  it("never shows a browser or platform error as it is", () => {
    for (const message of [
      "",
      "Failed to fetch",
      "<!DOCTYPE html>",
      '{"a":1}',
    ]) {
      expect(chatErrorNotice(new Error(message))).toEqual({
        text: "The response failed. Your message is still here - retry it.",
        fixInSettings: false,
      });
    }
  });
});
