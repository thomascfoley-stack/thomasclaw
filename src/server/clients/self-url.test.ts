import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    NEXT_PUBLIC_APP_URL: "https://app.test",
    VERCEL_PROJECT_PRODUCTION_URL: undefined as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

import { selfUrl } from "./self-url";

beforeEach(() => {
  mockEnv.env.VERCEL_PROJECT_PRODUCTION_URL = undefined;
});

describe("selfUrl", () => {
  it("targets this project's Vercel production domain when deployed", () => {
    mockEnv.env.VERCEL_PROJECT_PRODUCTION_URL = "thomasclaw-liard.vercel.app";

    expect(selfUrl("/api/cron/trustclaw/continue")).toBe(
      "https://thomasclaw-liard.vercel.app/api/cron/trustclaw/continue",
    );
  });

  it("falls back to the app URL when self-hosted", () => {
    expect(selfUrl("/api/telegram-webhook/continue")).toBe(
      "https://app.test/api/telegram-webhook/continue",
    );
  });
});
