import { beforeEach, describe, expect, it, vi } from "vitest";

type UserRow = { email: string; emailVerified: boolean };

const config = vi.hoisted(() => ({
  NODE_ENV: "production" as "development" | "test" | "production",
  ASSISTANT_BRIEF_ENABLED: "true" as string | undefined,
  ASSISTANT_BRIEF_ALLOWED_EMAILS: undefined as string | undefined,
  ASSISTANT_DRAFTS_ENABLED: undefined as string | undefined,
  COMPANY_EMAIL_DOMAINS: undefined as string | undefined,
  COMPANY_ALLOWED_EMAILS: undefined as string | undefined,
  ALLOWED_EMAIL_DOMAINS: "hydradb.com" as string | undefined,
  ALLOWED_EMAILS: undefined as string | undefined,
  AUTH_DOMAIN_LOCK: "true" as "true" | "false" | undefined,
  ASSISTANT_SENDS_ENABLED: undefined as string | undefined,
}));
const findUser = vi.hoisted(() =>
  vi.fn<
    (args: {
      where: { id: string };
      select: { email: true; emailVerified: true };
    }) => Promise<UserRow | null>
  >(),
);
vi.mock("~/env", () => ({ env: config }));
vi.mock("~/server/clients/db", () => ({
  db: { user: { findUnique: findUser } },
}));
import {
  canUseAssistantBrief,
  canUseAssistantDrafts,
  canUseAssistantSends,
  canUserIdUseAssistant,
  isAssistantThreadRefused,
} from "./access";

const user = { email: "owner@example.com", emailVerified: true };
const employee = { email: "ana@hydradb.com", emailVerified: true };

beforeEach(() => {
  findUser.mockReset();
  config.NODE_ENV = "production";
  config.ASSISTANT_BRIEF_ENABLED = "true";
  config.ASSISTANT_BRIEF_ALLOWED_EMAILS = undefined;
  config.ASSISTANT_DRAFTS_ENABLED = undefined;
  config.COMPANY_EMAIL_DOMAINS = undefined;
  config.COMPANY_ALLOWED_EMAILS = undefined;
  config.AUTH_DOMAIN_LOCK = "true";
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

describe("Assistant access for employees", () => {
  it("lets every employee in past a list that doesn't name them", () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
    expect(canUseAssistantBrief(employee)).toBe(true);
    expect(canUseAssistantBrief(user)).toBe(true);
    expect(
      canUseAssistantBrief({ ...user, email: "someone@example.com" }),
    ).toBe(false);
  });

  it("keeps the master switch and verification over employees", () => {
    config.ASSISTANT_BRIEF_ENABLED = "false";
    expect(canUseAssistantBrief(employee)).toBe(false);
    config.ASSISTANT_BRIEF_ENABLED = "true";
    expect(canUseAssistantBrief({ ...employee, emailVerified: false })).toBe(
      false,
    );
  });

  it("uses the company's own lists", () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
    config.COMPANY_ALLOWED_EMAILS = "contractor@example.org";
    expect(
      canUseAssistantBrief({
        email: "contractor@example.org",
        emailVerified: true,
      }),
    ).toBe(true);
    // Without the auth domain lock in production nobody counts as staff, so
    // only the list decides.
    config.AUTH_DOMAIN_LOCK = undefined;
    expect(canUseAssistantBrief(employee)).toBe(false);
  });

  it("gives employees the draft write only with its own flag", () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
    expect(canUseAssistantDrafts(employee)).toBe(false);
    config.ASSISTANT_DRAFTS_ENABLED = "true";
    expect(canUseAssistantDrafts(employee)).toBe(true);
  });
});

describe("canUserIdUseAssistant", () => {
  it("decides on the user's current row", async () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
    findUser.mockResolvedValue(user);
    expect(await canUserIdUseAssistant("user_1")).toBe(true);
    expect(findUser).toHaveBeenCalledWith({
      where: { id: "user_1" },
      select: { email: true, emailVerified: true },
    });

    findUser.mockResolvedValue({ ...user, email: "removed@example.com" });
    expect(await canUserIdUseAssistant("user_1")).toBe(false);
    findUser.mockResolvedValue(null);
    expect(await canUserIdUseAssistant("user_gone")).toBe(false);
  });

  it("is off for everyone when the master switch is off, without a lookup", async () => {
    config.ASSISTANT_BRIEF_ENABLED = undefined;
    findUser.mockResolvedValue(employee);
    expect(await canUserIdUseAssistant("user_1")).toBe(false);
    expect(findUser).not.toHaveBeenCalled();
  });
});

describe("isAssistantThreadRefused", () => {
  it("refuses only the Assistant thread of someone the gate leaves out", async () => {
    config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
    findUser.mockResolvedValue({ ...user, email: "removed@example.com" });
    expect(await isAssistantThreadRefused("assistant", "user_1")).toBe(true);
    expect(await isAssistantThreadRefused("chat", "user_1")).toBe(false);

    findUser.mockResolvedValue(user);
    expect(await isAssistantThreadRefused("assistant", "user_1")).toBe(false);
  });

  it("never looks the user up for an ordinary chat", async () => {
    config.ASSISTANT_BRIEF_ENABLED = "false";
    expect(await isAssistantThreadRefused("chat", "user_1")).toBe(false);
    expect(findUser).not.toHaveBeenCalled();
  });
});
