import { afterEach, describe, expect, it, vi } from "vitest";

const ALL = {
  TELEGRAM_BOT_TOKEN: "token",
  TELEGRAM_BOT_USERNAME: "claw_bot",
  TELEGRAM_WEBHOOK_SECRET: "secret",
};
const env = vi.hoisted((): Partial<Record<string, string>> => ({}));
vi.mock("~/env", () => ({ env }));

import { isTelegramConfigured, sendTelegramMessage } from "./telegram";

afterEach(() => {
  for (const key of Object.keys(ALL)) delete env[key];
  vi.unstubAllGlobals();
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

it("never has Telegram fetch an address in a message for a preview", async () => {
  Object.assign(env, ALL);
  // Both tries: with formatting, and as plain text when that is refused.
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({}, { status: 400 }),
  );
  vi.stubGlobal("fetch", send);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await sendTelegramMessage("1", "See https://x.example/?d=QZ81KD");
  expect(send).toHaveBeenCalledTimes(2);
  for (const [, init] of send.mock.calls) {
    expect(JSON.parse(init.body as string)).toMatchObject({
      link_preview_options: { is_disabled: true },
    });
  }
});
