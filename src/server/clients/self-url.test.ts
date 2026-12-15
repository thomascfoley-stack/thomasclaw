import { describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({
  env: {
    NEXT_PUBLIC_APP_URL: "https://app.test",
    // A custom domain that only forwards to the app.
    VERCEL_PROJECT_PRODUCTION_URL: "short.test",
  },
}));

import { selfUrl } from "./self-url";

describe("selfUrl", () => {
  it("targets the app's own address, not a domain that forwards to it", () => {
    expect(selfUrl("/api/cron/trustclaw/continue")).toBe(
      "https://app.test/api/cron/trustclaw/continue",
    );
  });
});
