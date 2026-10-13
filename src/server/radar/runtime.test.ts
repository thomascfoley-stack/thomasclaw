import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    NODE_ENV: "test" as "development" | "test" | "production",
    APIFY_TOKEN: undefined as string | undefined,
    RADAR_APIFY_WEBHOOK_SECRET: undefined as string | undefined,
    NEXT_PUBLIC_APP_URL: undefined as string | undefined,
    QSTASH_CURRENT_SIGNING_KEY: undefined as string | undefined,
    QSTASH_NEXT_SIGNING_KEY: undefined as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

const qstash = vi.hoisted(() => ({ enabled: false }));
vi.mock("~/server/clients/qstash", () => ({
  isQstashEnabled: () => qstash.enabled,
}));

import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  invocationDeadline,
  isPublicHttpsUrl,
  isRadarConfigured,
  radarBaseUrl,
  radarCatchUpAllowed,
  radarDashboardUrl,
  radarQstashEnabled,
  radarRouteUrl,
  radarWebhooksEnabled,
} from "./runtime";

const SECRET = "s".repeat(40);

beforeEach(() => {
  mockEnv.env.NODE_ENV = "test";
  mockEnv.env.APIFY_TOKEN = undefined;
  mockEnv.env.RADAR_APIFY_WEBHOOK_SECRET = undefined;
  mockEnv.env.NEXT_PUBLIC_APP_URL = undefined;
  mockEnv.env.QSTASH_CURRENT_SIGNING_KEY = undefined;
  mockEnv.env.QSTASH_NEXT_SIGNING_KEY = undefined;
  qstash.enabled = false;
});

describe("isRadarConfigured", () => {
  it("fails closed without APIFY_TOKEN", () => {
    expect(isRadarConfigured()).toBe(false);
    expect(RADAR_NOT_CONFIGURED_MESSAGE).toContain("APIFY_TOKEN");
    mockEnv.env.APIFY_TOKEN = "apify_api_test";
    expect(isRadarConfigured()).toBe(true);
  });
});

describe("isPublicHttpsUrl", () => {
  it.each([
    ["https://radar.example.com", true],
    ["https://example.vercel.app/", true],
    ["http://radar.example.com", false],
    ["https://localhost:3000", false],
    ["https://127.0.0.1", false],
    ["https://[::1]:3000", false],
    ["https://app.localhost", false],
    ["https://box.local", false],
    ["https://site.test", false],
    ["https://10.1.2.3", false],
    ["https://172.20.0.1", false],
    ["https://192.168.1.10", false],
    ["https://169.254.1.1", false],
    ["https://8.8.8.8", true],
    ["not a url", false],
  ])("%s -> %s", (url, expected) => {
    expect(isPublicHttpsUrl(url)).toBe(expected);
  });

  it("treats null as not public", () => {
    expect(isPublicHttpsUrl(null)).toBe(false);
  });
});

describe("base url and routes", () => {
  it("strips the trailing slash", () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com/";
    expect(radarBaseUrl()).toBe("https://radar.example.com");
    expect(radarRouteUrl("apify-webhook")).toBe(
      "https://radar.example.com/api/radar/apify-webhook",
    );
  });

  it("throws for a route without a base url", () => {
    expect(radarBaseUrl()).toBeNull();
    expect(() => radarRouteUrl("tick")).toThrow();
  });

  it("builds dashboard links", () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
    expect(radarDashboardUrl()).toBe(
      "https://radar.example.com/dashboard/radar",
    );
    expect(
      radarDashboardUrl({ view: "accounts", window: "7d", company: "c1" }),
    ).toBe(
      "https://radar.example.com/dashboard/radar?view=accounts&window=7d&company=c1",
    );
  });
});

describe("radarWebhooksEnabled", () => {
  it("needs a public https base and the secret", () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    mockEnv.env.RADAR_APIFY_WEBHOOK_SECRET = SECRET;
    expect(radarWebhooksEnabled()).toBe(false);

    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
    expect(radarWebhooksEnabled()).toBe(true);

    mockEnv.env.RADAR_APIFY_WEBHOOK_SECRET = undefined;
    expect(radarWebhooksEnabled()).toBe(false);
  });
});

describe("radarQstashEnabled", () => {
  it("needs QStash, a public base and a signing key", () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
    qstash.enabled = true;
    expect(radarQstashEnabled()).toBe(false);

    mockEnv.env.QSTASH_NEXT_SIGNING_KEY = "sig_next";
    expect(radarQstashEnabled()).toBe(true);

    mockEnv.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    expect(radarQstashEnabled()).toBe(false);

    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
    qstash.enabled = false;
    expect(radarQstashEnabled()).toBe(false);
  });
});

describe("radarCatchUpAllowed", () => {
  it("is production on a public base only", () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
    expect(radarCatchUpAllowed()).toBe(false);
    mockEnv.env.NODE_ENV = "production";
    expect(radarCatchUpAllowed()).toBe(true);
    mockEnv.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    expect(radarCatchUpAllowed()).toBe(false);
  });
});

describe("invocationDeadline", () => {
  it("adds the invocation budget", () => {
    expect(invocationDeadline(1_000)).toBe(271_000);
  });
});
