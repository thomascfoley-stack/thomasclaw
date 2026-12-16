// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({
  model: "",
  claude: { hasKey: false, companyKey: null as string | null },
  custom: undefined as
    | { models: { modelId: string; hasKey: boolean }[] }
    | undefined,
}));
vi.mock("~/clients/trpc", () => {
  const query = (data: () => unknown) => ({
    useQuery: () => ({ data: data() }),
  });
  return {
    trpc: {
      trustclaw: {
        getStatus: query(() => ({ hasInstance: true, redoOnboarding: false })),
        getComposioKeyStatus: query(() => ({ hasKey: true })),
        getAnthropicKeyStatus: query(() => answers.claude),
        getInstance: query(() => ({
          instance: { anthropicModel: answers.model },
        })),
        getCustomModels: query(() => answers.custom),
      },
    },
  };
});

import { useSetupNotices } from "./use-setup-notices";

const asksForKey = (model: string) => {
  answers.model = model;
  const { result } = renderHook(() => useSetupNotices());
  return result.current.some((notice) => notice.id === "ai-key");
};

beforeEach(() => {
  answers.claude = { hasKey: false, companyKey: null };
  answers.custom = {
    models: [
      { modelId: "openai/gpt-5.5", hasKey: true },
      { modelId: "openai/keyless", hasKey: false },
      { modelId: "anthropic/claude-opus-5-5", hasKey: false },
    ],
  };
});

describe("the missing AI key notice", () => {
  it("follows the key the chosen model runs on", () => {
    expect(asksForKey("claude-sonnet-5-5")).toBe(true);
    expect(asksForKey("house/kimi-k3")).toBe(true);
    expect(asksForKey("anthropic/claude-opus-5-5")).toBe(true);
    expect(asksForKey("openai/keyless")).toBe(true);
    expect(asksForKey("openai/gpt-5.5")).toBe(false);
    expect(asksForKey("company/gpt")).toBe(false);
  });

  it("lets an anthropic/ model use the Claude key", () => {
    answers.claude = { hasKey: true, companyKey: null };
    expect(asksForKey("anthropic/claude-opus-5-5")).toBe(false);
    expect(asksForKey("openai/keyless")).toBe(true);
  });

  it("waits until the saved models are known", () => {
    answers.custom = undefined;
    expect(asksForKey("openai/gpt-5.5")).toBe(false);
  });
});
