import { describe, expect, it } from "vitest";
import { chatErrorNotice, chatErrorToast } from "./chat-error";

describe("chatErrorNotice", () => {
  it("passes on what the server said, and points at Settings for a missing key", () => {
    expect(
      chatErrorNotice(
        new Error(
          "Add an AI key in Settings to start chatting, or pick a model you have a key for.",
        ),
      ),
    ).toEqual({
      text: "Add an AI key in Settings to start chatting, or pick a model you have a key for.",
      fixInSettings: true,
      replyMayArrive: false,
    });
    expect(
      chatErrorNotice(new Error("Rate limit exceeded. Please wait a moment.")),
    ).toEqual({
      text: "Rate limit exceeded. Please wait a moment.",
      fixInSettings: false,
      replyMayArrive: false,
    });
  });

  it("never shows a browser or platform error as it is", () => {
    for (const message of [
      "",
      "Failed to fetch",
      "The network connection was lost.",
      "Error in input stream",
      "<!DOCTYPE html>",
      '{"a":1}',
    ]) {
      expect(chatErrorNotice(new Error(message))).toEqual({
        text: "The response failed. Your message is still here - retry it.",
        fixInSettings: false,
        replyMayArrive: true,
      });
    }
  });

  it("expects a reply when the chat was only still busy", () => {
    expect(
      chatErrorNotice(new Error("This chat is still answering.")),
    ).toMatchObject({ replyMayArrive: true });
  });
});

describe("chatErrorToast", () => {
  it("rewords only the app's own limits", () => {
    expect(
      chatErrorToast(new Error("Too many requests - slow down and try again.")),
    ).toBe("You're sending messages too fast. Give it a moment.");
    expect(
      chatErrorToast(new Error("This chat is still answering a message.")),
    ).toBe("This chat is still answering. Wait for it to finish.");
  });

  it("shows a provider's limit on the user's own key as the server put it", () => {
    for (const reason of [
      "Your AI provider is limiting your key right now. Wait a minute and try again.",
      "Rate limit exceeded. Please wait a moment.",
      "Too many requests. Your plan allows 3 a minute.",
    ]) {
      expect(chatErrorToast(new Error(reason))).toBe(reason);
    }
    expect(chatErrorToast(new Error(""))).toBe("Message failed - try again");
  });
});
