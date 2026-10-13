import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);

import { radarTickBodySchema, requestRadarTick } from "./dispatch";
import { qstashMock, resetEnv } from "./testing/harness";

const fetchMock =
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.resetAllMocks();
  resetEnv({ NEXT_PUBLIC_APP_URL: "https://radar.example.com" });
  qstashMock.isQstashEnabled.mockReturnValue(false);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ accepted: true }), { status: 202 }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestRadarTick (delaySec 0: self-dispatch)", () => {
  it("POSTs /api/radar/tick with the cron bearer, depth header and body", async () => {
    const ok = await requestRadarTick({
      delaySec: 0,
      reason: "sync",
      pollAll: true,
      depth: 1,
    });
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://radar.example.com/api/radar/tick");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer cron_test_secret",
      "Content-Type": "application/json",
      "X-Radar-Tick-Depth": "2",
    });
    expect(JSON.parse(typeof init?.body === "string" ? init.body : "")).toEqual(
      { source: "self", reason: "sync", pollAll: true },
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses at the maximum chain depth", async () => {
    expect(
      await requestRadarTick({ delaySec: 0, reason: "resume", depth: 4 }),
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses without a base URL", async () => {
    resetEnv({ NEXT_PUBLIC_APP_URL: undefined });
    expect(await requestRadarTick({ delaySec: 0, reason: "finalize:x" })).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns false on a timeout or a non-2xx", async () => {
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error("timed out"), { name: "TimeoutError" }),
    );
    expect(await requestRadarTick({ delaySec: 0, reason: "webhook:r1" })).toBe(
      false,
    );
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 401 }));
    expect(await requestRadarTick({ delaySec: 0, reason: "webhook:r1" })).toBe(
      false,
    );
  });
});

describe("requestRadarTick (delaySec > 0: QStash re-arm)", () => {
  it("is a no-op without QStash", async () => {
    expect(await requestRadarTick({ delaySec: 600, reason: "rearm" })).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(qstashMock.publishQstashMessage).not.toHaveBeenCalled();
  });

  it("publishes a delayed, deduplicated message with QStash", async () => {
    resetEnv({
      NEXT_PUBLIC_APP_URL: "https://radar.example.com",
      QSTASH_TOKEN: "qstash_test",
      QSTASH_CURRENT_SIGNING_KEY: "sig_test",
    });
    qstashMock.isQstashEnabled.mockReturnValue(true);
    qstashMock.publishQstashMessage.mockResolvedValue({ messageId: "msg_1" });
    const before = Date.now();
    expect(await requestRadarTick({ delaySec: 600, reason: "rearm" })).toBe(
      true,
    );
    const arg = qstashMock.publishQstashMessage.mock.calls[0]?.[0];
    expect(arg?.destination).toBe("https://radar.example.com/api/radar/tick");
    expect(arg?.body).toBe('{"source":"qstash"}');
    const notBefore = arg?.notBefore?.getTime() ?? 0;
    expect(notBefore).toBeGreaterThanOrEqual(before + 600_000);
    expect(arg?.deduplicationId).toBe(
      `radar-tick:${Math.floor(notBefore / 600_000)}`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("radarTickBodySchema", () => {
  it("accepts the tick body and rejects unknown sources", () => {
    expect(
      radarTickBodySchema.parse({ source: "self", reason: "x", pollAll: true }),
    ).toEqual({
      source: "self",
      reason: "x",
      pollAll: true,
    });
    expect(radarTickBodySchema.safeParse({ source: "evil" }).success).toBe(
      false,
    );
  });
});
