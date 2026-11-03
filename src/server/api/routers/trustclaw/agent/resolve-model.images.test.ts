import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { acceptsToolResultImages } from "./resolve-model";

describe("acceptsToolResultImages", () => {
  it("is true for Claude presets and Anthropic custom models", () => {
    expect(acceptsToolResultImages("claude-opus-5-5")).toBe(true);
    expect(acceptsToolResultImages("anthropic/claude-sonnet-5-5")).toBe(true);
  });

  it("is false for house models and other providers", () => {
    expect(acceptsToolResultImages("house/kimi-k3")).toBe(false);
    expect(acceptsToolResultImages("house/deepseek")).toBe(false);
    expect(acceptsToolResultImages("openai/gpt-5")).toBe(false);
    expect(acceptsToolResultImages("google/gemini-3-pro")).toBe(false);
  });
});
