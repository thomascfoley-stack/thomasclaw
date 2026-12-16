import { afterEach, describe, expect, it, vi } from "vitest";

const ALL = {
  TELEGRAM_BOT_TOKEN: "token",
  TELEGRAM_BOT_USERNAME: "claw_bot",
  TELEGRAM_WEBHOOK_SECRET: "secret",
};
const env = vi.hoisted((): Partial<Record<string, string>> => ({}));
vi.mock("~/env", () => ({ env }));

import { isTelegramConfigured } from "./telegram";

afterEach(() => {
  for (const key of Object.keys(ALL)) delete env[key];
});

describe("isTelegramConfigured", () => {
  it("needs the token, the name and the webhook secret", () => {
    Object.assign(env, ALL);
    expect(isTelegramConfigured()).toBe(true);
    for (const key of Object.keys(ALL)) {
      Object.assign(env, ALL, { [key]: undefined });
      expect(isTelegramConfigured()).toBe(false);
    }
  });
});
