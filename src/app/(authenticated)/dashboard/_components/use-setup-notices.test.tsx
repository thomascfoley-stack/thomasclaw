// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({
  model: "",
  claude: { hasKey: false, companyKey: null as string | null },
  custom: undefined as
    | { models: { modelId: string; hasKey: boolean }[] }
    | undefined,
  autoRuns: {
    names: [] as string[],
    yearly: [] as { id: string; name: string }[],
  },
}));
vi.mock("~/clients/trpc", () => {
  const query = (data: () => unknown) => ({
    useQuery: () => ({ data: data() }),
  });
  return {
    trpc: {
      useUtils: () => ({
        trustclaw: {
          getAutoRuns: {
            setData: (
              _input: undefined,
              change: (
                runs: typeof answers.autoRuns,
              ) => typeof answers.autoRuns,
            ) => {
              answers.autoRuns = change(answers.autoRuns);
            },
          },
        },
      }),
      trustclaw: {
        getStatus: query(() => ({ hasInstance: true, redoOnboarding: false })),
        getComposioKeyStatus: query(() => ({ hasKey: true })),
        getAnthropicKeyStatus: query(() => answers.claude),
        getInstance: query(() => ({
          instance: { userId: "ada", anthropicModel: answers.model },
        })),
        getAutoRuns: query(() => answers.autoRuns),
        getCustomModels: query(() => answers.custom),
      },
    },
  };
});

import { useSetupNotices } from "./use-setup-notices";

const noticesFor = (model: string) => {
  answers.model = model;
  return renderHook(() => useSetupNotices()).result.current;
};
const asksForKey = (model: string) =>
  noticesFor(model).some((notice) => notice.id === "ai-key");

beforeEach(() => {
  localStorage.clear();
  answers.autoRuns = { names: [], yearly: [] };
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

describe("the notice about what runs by itself", () => {
  const saysWhatRuns = (model: string) =>
    noticesFor(model).find((notice) => notice.id === "auto-runs");

  const runs = (...names: string[]) => {
    answers.autoRuns = { names, yearly: [] };
  };

  beforeEach(() => {
    answers.claude = { hasKey: true, companyKey: null };
    runs("Morning standup", "Smoke break");
  });

  it("names what runs and leads to the switches", () => {
    expect(saysWhatRuns("claude-sonnet-5-5")).toMatchObject({
      title: "These run by themselves on your AI key",
      detail: "Morning standup, Smoke break. Turn off any you don't want.",
      href: "/dashboard/settings?tab=schedules#scheduled-tasks",
    });
    runs("Smoke break");
    expect(saysWhatRuns("claude-sonnet-5-5")).toMatchObject({
      title: "This runs by itself on your AI key",
      detail: "Smoke break. Turn it off if you don't want it.",
    });
  });

  it("stays away when nothing runs, or not on the person's own key", () => {
    expect(saysWhatRuns("openai/keyless")).toBeUndefined();
    expect(saysWhatRuns("company/gpt")).toBeUndefined();
    answers.claude = { hasKey: false, companyKey: "Acme" };
    expect(saysWhatRuns("claude-sonnet-5-5")).toBeUndefined();
    runs();
    expect(saysWhatRuns("openai/gpt-5.5")).toBeUndefined();
  });

  it("comes back once dismissed only for something new", () => {
    runs("Smoke break");
    saysWhatRuns("claude-sonnet-5-5")?.onDismiss?.();
    expect(answers.autoRuns.names).toEqual([]);
    runs("Smoke break");
    expect(saysWhatRuns("claude-sonnet-5-5")).toBeUndefined();
    runs("Morning standup", "Smoke break");
    expect(saysWhatRuns("claude-sonnet-5-5")?.detail).toBe(
      "Morning standup. Turn it off if you don't want it.",
    );
  });
});

describe("the notice about dated reminders", () => {
  const says = () =>
    noticesFor("company/gpt").find((notice) => notice.id === "yearly");
  const tasks = (...names: string[]) => {
    answers.autoRuns = {
      names: [],
      yearly: names.map((name) => ({ id: `id of ${name}`, name })),
    };
  };

  it("names some and leads to where they can be set to run once", () => {
    expect(says()).toBeUndefined();
    tasks("Dentist");
    expect(says()).toMatchObject({
      title: "This dated reminder comes back every year",
      detail: '"Dentist". Press "Only once" beside it if once is enough.',
      href: "/dashboard/settings?tab=schedules#scheduled-tasks",
    });
    tasks("Dentist", "Passport", "Rent", "Taxes", "Visa");
    expect(says()).toMatchObject({
      title: "These dated reminders come back every year",
      detail:
        '"Dentist", "Passport", "Rent", 2 more. Press "Only once" beside any you need just once.',
    });
  });

  it("stays away once dismissed, also when a task is renamed", () => {
    tasks("Dentist");
    says()?.onDismiss?.();
    answers.autoRuns.yearly = [{ id: "id of Dentist", name: "The dentist" }];
    expect(says()).toBeUndefined();
  });
});
