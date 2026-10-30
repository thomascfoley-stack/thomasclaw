import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    QSTASH_TOKEN: "qstash_test_token" as string | undefined,
    NEXT_PUBLIC_APP_URL: "https://radar.example.com" as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/db", () => ({ db: {} }));

import {
  getQstashSchedule,
  publishQstashMessage,
  upsertQstashSchedule,
} from "./qstash";

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

function jsonResponse(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function call(i: number): { url: string; init: RequestInit; headers: Headers } {
  const c = fetchMock.mock.calls[i];
  if (!c) throw new Error(`fetch call ${i} missing`);
  const [input, init = {}] = c;
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  return { url, init, headers: new Headers(init.headers) };
}

const DEST = "https://radar.example.com/api/radar/tick";

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mockEnv.env.QSTASH_TOKEN = "qstash_test_token";
  mockEnv.env.NEXT_PUBLIC_APP_URL = "https://radar.example.com";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("upsertQstashSchedule", () => {
  it("posts to /schedules with the schedule id and cron headers", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ scheduleId: "radar-tick" }));
    await expect(
      upsertQstashSchedule({
        scheduleId: "radar-tick",
        destination: DEST,
        cron: "*/10 * * * *",
      }),
    ).resolves.toEqual({ scheduleId: "radar-tick" });
    const { url, init, headers } = call(0);
    expect(url).toBe(`https://qstash.upstash.io/v2/schedules/${DEST}`);
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer qstash_test_token");
    expect(headers.get("Upstash-Cron")).toBe("*/10 * * * *");
    expect(headers.get("Upstash-Schedule-Id")).toBe("radar-tick");
    expect(headers.get("Upstash-Retries")).toBe("3");
  });

  it("throws on a non-ok response", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "bad" }, 400));
    await expect(
      upsertQstashSchedule({
        scheduleId: "radar-tick",
        destination: DEST,
        cron: "*/10 * * * *",
      }),
    ).rejects.toThrow();
  });
});

describe("getQstashSchedule", () => {
  it("returns null on 404", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 404));
    await expect(getQstashSchedule("radar-tick")).resolves.toBeNull();
  });

  it("parses a schedule", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        scheduleId: "radar-tick",
        destination: DEST,
        cron: "*/10 * * * *",
        isPaused: false,
        createdAt: 1,
      }),
    );
    await expect(getQstashSchedule("radar-tick")).resolves.toEqual({
      scheduleId: "radar-tick",
      destination: DEST,
      cron: "*/10 * * * *",
      isPaused: false,
    });
  });
});

describe("publishQstashMessage", () => {
  it("sends delay and dedupe headers", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ messageId: "msg_1" }));
    const notBefore = new Date("2026-10-13T15:00:00.000Z");
    await expect(
      publishQstashMessage({
        destination: DEST,
        body: "{}",
        notBefore,
        deduplicationId: "radar-tick-1",
      }),
    ).resolves.toEqual({ messageId: "msg_1" });
    const { url, headers } = call(0);
    expect(url).toBe(`https://qstash.upstash.io/v2/publish/${DEST}`);
    expect(headers.get("Upstash-Not-Before")).toBe(
      String(Math.floor(notBefore.getTime() / 1000)),
    );
    expect(headers.get("Upstash-Deduplication-Id")).toBe("radar-tick-1");
  });

  it("sanitizes the dedupe id and forwards custom headers", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ messageId: "msg_2" }));
    await publishQstashMessage({
      destination: DEST,
      body: "{}",
      deduplicationId: "chat:conv_1:1700000000000:2",
      forwardHeaders: { Authorization: "Bearer cron-secret" },
    });
    const { headers } = call(0);
    expect(headers.get("Upstash-Deduplication-Id")).toBe(
      "chat-conv_1-1700000000000-2",
    );
    expect(headers.get("Upstash-Forward-Authorization")).toBe(
      "Bearer cron-secret",
    );
  });

  it("returns null when QStash is not enabled or the call fails", async () => {
    mockEnv.env.QSTASH_TOKEN = undefined;
    await expect(
      publishQstashMessage({ destination: DEST, body: "{}" }),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    mockEnv.env.QSTASH_TOKEN = "qstash_test_token";
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
    await expect(
      publishQstashMessage({ destination: DEST, body: "{}" }),
    ).resolves.toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(
      publishQstashMessage({ destination: DEST, body: "{}" }),
    ).resolves.toBeNull();
  });
});
