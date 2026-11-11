import { describe, expect, it } from "vitest";
import {
  NO_PERSONALITY,
  resolveChatAgent,
  stampFromDefaults,
} from "./chat-agent";

const defaults = {
  activePersonalityId: "p-default",
  activeMemoryBucket: "general",
};

describe("resolveChatAgent", () => {
  it("follows the instance defaults when the chat sets nothing", () => {
    expect(
      resolveChatAgent({ personalityId: null, memoryBucket: null }, defaults),
    ).toEqual({ personalityId: "p-default", memoryBucket: "general" });
  });

  it("uses the chat's own personality and bucket over the defaults", () => {
    expect(
      resolveChatAgent(
        { personalityId: "p-unhinged", memoryBucket: "sales" },
        defaults,
      ),
    ).toEqual({ personalityId: "p-unhinged", memoryBucket: "sales" });
  });

  it("lets a chat opt out of a personality the default has", () => {
    expect(
      resolveChatAgent(
        { personalityId: NO_PERSONALITY, memoryBucket: null },
        defaults,
      ).personalityId,
    ).toBeNull();
  });
});

describe("stampFromDefaults", () => {
  it("records no personality explicitly, so a later default can't leak in", () => {
    expect(
      stampFromDefaults({
        activePersonalityId: null,
        activeMemoryBucket: "sales",
      }),
    ).toEqual({ personalityId: NO_PERSONALITY, memoryBucket: "sales" });
  });
});
