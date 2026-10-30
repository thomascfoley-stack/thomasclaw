import { describe, expect, it } from "vitest";
import { memoryOptOut } from "./memory-opt-out";
import { CONTINUE_PROMPT } from "./run-segments";

describe("memoryOptOut", () => {
  it.each([
    "Answer without memory.",
    "don't use your memory for this",
    "Do not use memory, just answer from the doc",
    "draft the email without using any memories",
    "Ignore your memories and start fresh",
    "skip memory this time please",
    "never check hydradb memory here",
    "Don't save this.",
    "Please don't remember any of this",
    "ok. Don't store that",
  ])("opts out on %j", (text) => {
    expect(memoryOptOut(text)).toBe(true);
  });

  it.each([
    "What do you remember about Acme?",
    "I don't remember this at all, can you look it up?",
    "fix the memory leak without memory usage spiking",
    "Write it without memory leaks",
    "Save this to memory: I prefer short replies",
    "Remember that the launch moved to Friday",
    "why is my memory usage so high",
    "",
    CONTINUE_PROMPT,
  ])("keeps memory on for %j", (text) => {
    expect(memoryOptOut(text)).toBe(false);
  });
});
