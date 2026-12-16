import { expect, it } from "vitest";
import { modelAfterDelete } from "./deleteCustomModel.fallback";

const openai = { modelId: "openai/gpt-5.5", hasKey: true };
const kimi = { modelId: "moonshot/kimi-k3", hasKey: true };
const keyless = { modelId: "anthropic/claude-opus-5-5", hasKey: false };

it("moves to the newest other model that has a key", () => {
  expect(modelAfterDelete([openai, kimi, keyless], false)).toBe(kimi);
});

it("moves to the default Claude model when Claude has a key", () => {
  expect(modelAfterDelete([openai], true)).toBeNull();
});

it("has nowhere else to go when no other model has a key", () => {
  expect(modelAfterDelete([keyless], false)).toBeNull();
});
