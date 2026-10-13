import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    NODE_ENV: "production" as "development" | "test" | "production",
    CRON_SECRET: "cron-secret-example-0001" as string | undefined,
    NEXT_PUBLIC_APP_URL: "https://radar.example.com" as string | undefined,
    RADAR_APIFY_WEBHOOK_SECRET: "w".repeat(40) as string | undefined,
    QSTASH_CURRENT_SIGNING_KEY: undefined as string | undefined,
    QSTASH_NEXT_SIGNING_KEY: undefined as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

const qstash = vi.hoisted(() => ({
  verifyQstashSignature:
    vi.fn<(signature: string, body: string, url: string) => Promise<boolean>>(),
}));
vi.mock("~/server/clients/qstash", () => ({
  isQstashEnabled: () => false,
  verifyQstashSignature: qstash.verifyQstashSignature,
}));

import {
  RADAR_WEBHOOK_SECRET_HEADER,
  authorizeApifyWebhook,
  authorizeCronRequest,
  authorizeMachinePost,
  safeEqual,
} from "./route-auth";

const CRON = "cron-secret-example-0001";
const WEBHOOK_SECRET = "w".repeat(40);

function req(
  url: string,
  headers: Record<string, string> = {},
  method = "GET",
): Request {
  return new Request(url, { method, headers });
}

let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  mockEnv.env.NODE_ENV = "production";
  mockEnv.env.CRON_SECRET = CRON;
  mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
  mockEnv.env.RADAR_APIFY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  qstash.verifyQstashSignature.mockReset();
  qstash.verifyQstashSignature.mockResolvedValue(false);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
});

describe("safeEqual", () => {
  it("compares exactly, including different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});

describe("authorizeCronRequest (matches /api/cron/trustclaw)", () => {
  it("allows development without a header", () => {
    mockEnv.env.NODE_ENV = "development";
    expect(
      authorizeCronRequest(req("https://radar.example.com/api/radar/scan")),
    ).toEqual({ ok: true, via: "dev" });
  });

  it("returns 503 when CRON_SECRET is missing", async () => {
    mockEnv.env.CRON_SECRET = undefined;
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan", {
        authorization: "Bearer undefined",
      }),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(503);
    expect(await r.response.text()).toBe(
      "Server misconfigured: CRON_SECRET missing",
    );
  });

  it("returns 503 when CRON_SECRET is empty", () => {
    mockEnv.env.CRON_SECRET = "";
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan", {
        authorization: "Bearer ",
      }),
    );
    expect(r.ok ? 200 : r.response.status).toBe(503);
  });

  it("returns 401 without an Authorization header", () => {
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan"),
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("returns 401 for a wrong bearer", () => {
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan", {
        authorization: "Bearer wrong-secret",
      }),
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("returns 401 for the right secret without the Bearer prefix", () => {
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan", { authorization: CRON }),
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("accepts the exact bearer", () => {
    expect(
      authorizeCronRequest(
        req("https://radar.example.com/api/radar/scan", {
          authorization: `Bearer ${CRON}`,
        }),
      ),
    ).toEqual({ ok: true, via: "bearer" });
  });

  it("is not open in test or production mode", () => {
    mockEnv.env.NODE_ENV = "test";
    const r = authorizeCronRequest(
      req("https://radar.example.com/api/radar/scan"),
    );
    expect(r.ok).toBe(false);
  });
});

describe("authorizeMachinePost", () => {
  const url = "https://radar.example.com/api/radar/tick";

  it("accepts the cron bearer without checking a signature", async () => {
    const r = await authorizeMachinePost(
      req(url, { authorization: `Bearer ${CRON}` }, "POST"),
      "{}",
      "tick",
    );
    expect(r).toEqual({ ok: true, via: "bearer" });
    expect(qstash.verifyQstashSignature).not.toHaveBeenCalled();
  });

  it("returns 401 with neither a bearer nor a signature", async () => {
    const r = await authorizeMachinePost(req(url, {}, "POST"), "{}", "tick");
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("verifies a QStash signature against the exact route URL", async () => {
    qstash.verifyQstashSignature.mockResolvedValue(true);
    const body = '{"source":"qstash"}';
    const r = await authorizeMachinePost(
      req(url, { "upstash-signature": "sig.example.value" }, "POST"),
      body,
      "tick",
    );
    expect(r).toEqual({ ok: true, via: "qstash" });
    expect(qstash.verifyQstashSignature).toHaveBeenCalledWith(
      "sig.example.value",
      body,
      "https://radar.example.com/api/radar/tick",
    );
  });

  it("uses the route's own URL for scan and roster", async () => {
    qstash.verifyQstashSignature.mockResolvedValue(true);
    await authorizeMachinePost(
      req(
        "https://radar.example.com/api/radar/roster",
        { "upstash-signature": "sig" },
        "POST",
      ),
      "",
      "roster",
    );
    expect(qstash.verifyQstashSignature).toHaveBeenLastCalledWith(
      "sig",
      "",
      "https://radar.example.com/api/radar/roster",
    );
  });

  it("rejects a bad signature with 401 and logs the expected URL, never the signature or body", async () => {
    const r = await authorizeMachinePost(
      req(url, { "upstash-signature": "secret-signature-value" }, "POST"),
      '{"source":"body-marker"}',
      "tick",
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(logged).toContain(
      "expected=https://radar.example.com/api/radar/tick",
    );
    expect(logged).toContain("route=tick");
    expect(logged).not.toContain("secret-signature-value");
    expect(logged).not.toContain("body-marker");
  });

  it("rejects a signature when NEXT_PUBLIC_APP_URL is unset", async () => {
    mockEnv.env.NEXT_PUBLIC_APP_URL = undefined;
    qstash.verifyQstashSignature.mockResolvedValue(true);
    const r = await authorizeMachinePost(
      req(url, { "upstash-signature": "sig" }, "POST"),
      "",
      "scan",
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
    expect(qstash.verifyQstashSignature).not.toHaveBeenCalled();
  });

  it("a wrong bearer plus a bad signature is 401", async () => {
    const r = await authorizeMachinePost(
      req(
        url,
        { authorization: "Bearer nope", "upstash-signature": "sig" },
        "POST",
      ),
      "",
      "tick",
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("a wrong bearer plus a valid signature is accepted as qstash", async () => {
    qstash.verifyQstashSignature.mockResolvedValue(true);
    const r = await authorizeMachinePost(
      req(
        url,
        { authorization: "Bearer nope", "upstash-signature": "sig" },
        "POST",
      ),
      "",
      "tick",
    );
    expect(r).toEqual({ ok: true, via: "qstash" });
  });

  it("keeps the 503 for a missing CRON_SECRET when no signature is sent", async () => {
    mockEnv.env.CRON_SECRET = undefined;
    const r = await authorizeMachinePost(req(url, {}, "POST"), "", "tick");
    expect(r.ok ? 200 : r.response.status).toBe(503);
  });

  it("is open in development", async () => {
    mockEnv.env.NODE_ENV = "development";
    expect(
      await authorizeMachinePost(req(url, {}, "POST"), "", "tick"),
    ).toEqual({ ok: true, via: "dev" });
  });
});

describe("authorizeApifyWebhook", () => {
  const url = "https://radar.example.com/api/radar/apify-webhook";

  it("returns 503 when RADAR_APIFY_WEBHOOK_SECRET is unset", () => {
    mockEnv.env.RADAR_APIFY_WEBHOOK_SECRET = undefined;
    const r = authorizeApifyWebhook(
      req(url, { [RADAR_WEBHOOK_SECRET_HEADER]: WEBHOOK_SECRET }, "POST"),
    );
    expect(r.ok ? 200 : r.response.status).toBe(503);
  });

  it("returns 401 when the header is missing", () => {
    const r = authorizeApifyWebhook(req(url, {}, "POST"));
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("returns 401 for a wrong secret", () => {
    const r = authorizeApifyWebhook(
      req(url, { [RADAR_WEBHOOK_SECRET_HEADER]: "x".repeat(40) }, "POST"),
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("accepts the secret in X-Radar-Webhook-Secret (case-insensitive header)", () => {
    expect(
      authorizeApifyWebhook(
        req(url, { "X-Radar-Webhook-Secret": WEBHOOK_SECRET }, "POST"),
      ),
    ).toEqual({ ok: true });
  });

  it("header transport ignores ?s=", () => {
    const r = authorizeApifyWebhook(
      req(`${url}?s=${WEBHOOK_SECRET}`, {}, "POST"),
      "header",
    );
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("query transport reads ?s= and ignores the header", () => {
    expect(
      authorizeApifyWebhook(
        req(`${url}?s=${encodeURIComponent(WEBHOOK_SECRET)}`, {}, "POST"),
        "query",
      ),
    ).toEqual({ ok: true });
    const viaHeader = authorizeApifyWebhook(
      req(url, { [RADAR_WEBHOOK_SECRET_HEADER]: WEBHOOK_SECRET }, "POST"),
      "query",
    );
    expect(viaHeader.ok ? 200 : viaHeader.response.status).toBe(401);
  });

  it("query transport rejects a wrong ?s=", () => {
    const r = authorizeApifyWebhook(req(`${url}?s=wrong`, {}, "POST"), "query");
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });

  it("is NOT open in development", () => {
    mockEnv.env.NODE_ENV = "development";
    const r = authorizeApifyWebhook(req(url, {}, "POST"));
    expect(r.ok ? 200 : r.response.status).toBe(401);
  });
});
