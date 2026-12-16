import { describe, expect, it } from "vitest";
import { closestNames, isUnlistedName } from "./model-name-match";

describe("isUnlistedName", () => {
  it.each([
    ["openrouter", "moonshotai/kimi-k3:nitro", "moonshotai/kimi-k3"],
    ["openrouter", "moonshotai/kimi-k3:online", "moonshotai/kimi-k3"],
    ["anthropic", "claude-haiku-4-5", "claude-haiku-4-5-20251001"],
    ["xai", "grok-4", "grok-4-0709"],
    ["xai", "grok-4-latest", "grok-4-0709"],
    ["xai", "grok-4.7-latest", "grok-4.7"],
  ])("%s takes %s when %s is listed", (provider, name, listed) => {
    expect(isUnlistedName(provider, name, [listed])).toBe(true);
  });

  it.each([
    ["openrouter", "moonshotai/kimi-k33:nitro", "moonshotai/kimi-k3"],
    ["openrouter", "moonshotai/kimi-k3:free", "moonshotai/kimi-k3"],
    ["openrouter", "moonshotai/kimi-k3-latest", "moonshotai/kimi-k3"],
    ["anthropic", "claude-haiku", "claude-haiku-4-5-20251001"],
    ["anthropic", "claude-haiku-4-5-latest", "claude-haiku-4-5-20251001"],
    ["xai", "grok-latest", "grok-4.7"],
    // Other providers list every name they take.
    ["openai", "gpt-5.5-latest", "gpt-5.5"],
    ["openai", "gpt-5.5:online", "gpt-5.5"],
  ])("%s doesn't take %s when only %s is listed", (provider, name, listed) => {
    expect(isUnlistedName(provider, name, [listed])).toBe(false);
  });
});

describe("closestNames", () => {
  it("finds the name that was meant", () => {
    const listed = ["gpt-4.1", "gpt-5.5", "gpt-5.5-mini", "gpt-5.5-pro"];
    for (const typo of ["gpt-5.5x", "gpt5.5", "GPT-5.5", "gtp-5.5"]) {
      expect(closestNames(typo, listed)).toEqual(["gpt-5.5"]);
    }
  });

  it("looks past the maker's name", () => {
    expect(closestNames("kimi-k3", ["x/grok-4", "moonshotai/kimi-k3"])).toEqual(
      ["moonshotai/kimi-k3"],
    );
  });

  it("offers the newest few when several are as close", () => {
    const listed = ["gpt-5.1", "gpt-5.2", "gpt-5.4", "gpt-5.10"];
    expect(closestNames("gpt-5.7", listed)).toEqual([
      "gpt-5.4",
      "gpt-5.2",
      "gpt-5.1",
    ]);
  });

  it("says nothing when nothing is close", () => {
    expect(closestNames("llama-9-mega", ["gpt-5.5"])).toEqual([]);
    expect(closestNames("o9", ["gpt-5.5"])).toEqual([]);
  });
});
