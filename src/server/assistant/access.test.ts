import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  ASSISTANT_BRIEF_ENABLED: "true" as string | undefined,
  ASSISTANT_BRIEF_ALLOWED_EMAILS: undefined as string | undefined,
  ASSISTANT_DRAFTS_ENABLED: undefined as string | undefined,
  ASSISTANT_SENDS_ENABLED: undefined as string | undefined,
}));
vi.mock("~/env", () => ({ env: config }));
import {
  canUseAssistantBrief,
  canUseAssistantDrafts,
  canUseAssistantSends,
} from "./access";

const user = { email: "owner@example.com", emailVerified: true };

beforeEach(() => {
  config.ASSISTANT_BRIEF_ENABLED = "true";
  config.ASSISTANT_BRIEF_ALLOWED_EMAILS = undefined;
  config.ASSISTANT_DRAFTS_ENABLED = undefined;
  config.ASSISTANT_SENDS_ENABLED = undefined;
});

describe("Assistant brief access", () => {
  it("is off by default and requires a verified signed-in account", () => {
    config.ASSISTANT_BRIEF_ENABLED = undefined;
    expect(canUseAssistantBrief(user)).toBe(false);
    config.ASSISTANT_BRIEF_ENABLED = "false";
    expect(canUseAssistantBrief(user)).toBe(false);
    config.ASSISTANT_BRIEF_ENABLED = "true";
    expect(canUseAssistantBrief(null)).toBe(false);
    expect(canUseAssistantBrief({ ...user, emailVerified: false })).toBe(false);
    expect(canUseAssistantBrief(user)).toBe(true);
  });

  it("uses exact normalized allow-list addresses, not substrings or domains", () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS =
      " OWNER@EXAMPLE.COM, other@example.org ";
    expect(canUseAssistantBrief(user)).toBe(true);
    expect(
      canUseAssistantBrief({ ...user, email: "other-owner@example.com" }),
    ).toBe(false);
    expect(
      canUseAssistantBrief({ ...user, email: "someone@example.com" }),
    ).toBe(false);
  });

  it("keeps the draft write off until its own flag is set, on top of the brief gate", () => {
    expect(canUseAssistantDrafts(user)).toBe(false);
    config.ASSISTANT_DRAFTS_ENABLED = "false";
    expect(canUseAssistantDrafts(user)).toBe(false);
    config.ASSISTANT_DRAFTS_ENABLED = "true";
    expect(canUseAssistantDrafts(user)).toBe(true);
    config.ASSISTANT_BRIEF_ENABLED = "false";
    expect(canUseAssistantDrafts(user)).toBe(false);
    config.ASSISTANT_BRIEF_ENABLED = "true";
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "other@example.org";
    expect(canUseAssistantDrafts(user)).toBe(false);
  });

  it("keeps sends off until their own flag is set, on top of the drafts and brief gates", () => {
    config.ASSISTANT_DRAFTS_ENABLED = "true";
    expect(canUseAssistantSends(user)).toBe(false);
    config.ASSISTANT_SENDS_ENABLED = "false";
    expect(canUseAssistantSends(user)).toBe(false);
    config.ASSISTANT_SENDS_ENABLED = "true";
    expect(canUseAssistantSends(user)).toBe(true);
    expect(canUseAssistantSends({ ...user, emailVerified: false })).toBe(false);
    expect(canUseAssistantSends(null)).toBe(false);
    config.ASSISTANT_DRAFTS_ENABLED = undefined;
    expect(canUseAssistantSends(user)).toBe(false);
    config.ASSISTANT_DRAFTS_ENABLED = "true";
    config.ASSISTANT_BRIEF_ENABLED = "false";
    expect(canUseAssistantSends(user)).toBe(false);
    config.ASSISTANT_BRIEF_ENABLED = "true";
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "other@example.org";
    expect(canUseAssistantSends(user)).toBe(false);
  });
});
