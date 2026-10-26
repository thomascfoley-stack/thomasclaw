import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mockEnv = vi.hoisted(() => ({
  env: { APIFY_TOKEN: "apify_api_test_token" as string | undefined },
}));
vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/qstash", () => ({ isQstashEnabled: () => false }));

import {
  ApifyError,
  abortActorRun,
  apifyErrorItemText,
  buildRadarWebhook,
  getActorRun,
  getDatasetItems,
  getRunInput,
  getRunLog,
  isApifyItemLimitText,
  isApifyCapacityError,
  isApifyPlanLimitError,
  startActorRun,
} from "./apify";

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

function jsonResponse(
  body: object,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function callUrl(i: number): URL {
  const call = fetchMock.mock.calls[i];
  if (!call) throw new Error(`fetch call ${i} missing`);
  const [input] = call;
  return input instanceof URL
    ? input
    : new URL(typeof input === "string" ? input : input.url);
}

function callHeaders(i: number): Headers {
  const call = fetchMock.mock.calls[i];
  if (!call) throw new Error(`fetch call ${i} missing`);
  return new Headers(call[1]?.headers);
}

const RUN = {
  id: "RunAbc12345",
  actId: "ActXyz12345",
  status: "RUNNING",
  defaultDatasetId: "DsQwe12345",
  startedAt: "2026-10-13T14:00:00.000Z",
  finishedAt: null,
  statusMessage: null,
  usageTotalUsd: 0.01,
};

const SECRET = "secret-value-0123456789abcdef0123456789";

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  mockEnv.env.APIFY_TOKEN = "apify_api_test_token";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("buildRadarWebhook", () => {
  it("puts the secret in headersTemplate for header transport", () => {
    const hook = buildRadarWebhook({
      radarRunId: "cmabc0000000000000000001",
      attempt: 2,
      requestUrl: "https://radar.example.com/api/radar/apify-webhook",
      secret: SECRET,
      transport: "header",
    });
    expect(hook.eventTypes).toEqual([
      "ACTOR.RUN.SUCCEEDED",
      "ACTOR.RUN.FAILED",
      "ACTOR.RUN.TIMED_OUT",
      "ACTOR.RUN.ABORTED",
    ]);
    expect(hook.requestUrl).toBe(
      "https://radar.example.com/api/radar/apify-webhook",
    );
    expect(JSON.parse(hook.headersTemplate ?? "{}")).toEqual({
      "X-Radar-Webhook-Secret": SECRET,
    });
    expect(hook.idempotencyKey).toBe("radar-cmabc0000000000000000001-2");
    expect(hook.payloadTemplate).toContain(
      '"radarRunId":"cmabc0000000000000000001"',
    );
    expect(hook.payloadTemplate).toContain('"apifyRunId":{{resource.id}}');
  });

  it("puts the secret in the query for query transport", () => {
    const hook = buildRadarWebhook({
      radarRunId: "cmabc0000000000000000001",
      attempt: 1,
      requestUrl: "https://radar.example.com/api/radar/apify-webhook",
      secret: "a b",
      transport: "query",
    });
    expect(hook.requestUrl).toBe(
      "https://radar.example.com/api/radar/apify-webhook?s=a%20b",
    );
    expect(hook.headersTemplate).toBeUndefined();
  });
});

describe("startActorRun", () => {
  it("sends base64 JSON webhooks, limits and Bearer auth", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: RUN }, 201));
    const hook = buildRadarWebhook({
      radarRunId: "cmabc0000000000000000001",
      attempt: 1,
      requestUrl: "https://radar.example.com/api/radar/apify-webhook",
      secret: SECRET,
      transport: "header",
    });
    const run = await startActorRun({
      actorName: "harvestapi~linkedin-profile-reactions",
      input: {
        profiles: ["https://www.linkedin.com/in/jordan-example-0001"],
        maxItems: 10,
        postedLimit: "month",
      },
      webhooks: [hook],
      timeoutSecs: 1800,
      maxItems: 500,
      maxTotalChargeUsd: 1.5,
    });
    expect(run).toEqual({ ...RUN, status: "RUNNING" });
    const url = callUrl(0);
    expect(url.pathname).toBe(
      "/v2/acts/harvestapi~linkedin-profile-reactions/runs",
    );
    expect(url.searchParams.get("timeout")).toBe("1800");
    expect(url.searchParams.get("maxItems")).toBe("500");
    expect(url.searchParams.get("maxTotalChargeUsd")).toBe("1.5");
    expect(url.searchParams.get("token")).toBeNull();
    const encoded = url.searchParams.get("webhooks");
    expect(encoded).not.toBeNull();
    const decoded = z
      .array(z.object({ headersTemplate: z.string().optional() }).passthrough())
      .parse(JSON.parse(Buffer.from(encoded ?? "", "base64").toString("utf8")));
    expect(decoded).toHaveLength(1);
    expect(JSON.parse(decoded[0]?.headersTemplate ?? "{}")).toEqual({
      "X-Radar-Webhook-Secret": SECRET,
    });
    expect(callHeaders(0).get("Authorization")).toBe(
      "Bearer apify_api_test_token",
    );
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    expect(typeof body === "string" ? JSON.parse(body) : null).toEqual({
      profiles: ["https://www.linkedin.com/in/jordan-example-0001"],
      maxItems: 10,
      postedLimit: "month",
    });
  });

  it("omits webhooks when none are passed", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: RUN }, 201));
    await startActorRun({
      actorName: "harvestapi~linkedin-profile-scraper",
      input: { urls: ["https://www.linkedin.com/in/jordan-example-0001"] },
      webhooks: [],
      timeoutSecs: 600,
    });
    const url = callUrl(0);
    expect(url.searchParams.has("webhooks")).toBe(false);
    expect(url.searchParams.has("maxItems")).toBe(false);
  });

  it("does not retry a 429 or a 5xx and never leaks the query", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { type: "rate-limit-exceeded", message: "Too many" } },
        429,
      ),
    );
    const hook = buildRadarWebhook({
      radarRunId: "cmabc0000000000000000001",
      attempt: 1,
      requestUrl: "https://radar.example.com/api/radar/apify-webhook",
      secret: SECRET,
      transport: "query",
    });
    const error = await startActorRun({
      actorName: "harvestapi~linkedin-profile-comments",
      input: {},
      webhooks: [hook],
      timeoutSecs: 60,
    }).catch((e: Error) => e);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(ApifyError);
    if (!(error instanceof ApifyError)) return;
    expect(error.status).toBe(429);
    expect(error.retryable).toBe(true);
    expect(error.errorType).toBe("rate-limit-exceeded");
    expect(isApifyPlanLimitError(error)).toBe(false);
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("webhooks");
    expect(error.message).not.toContain("?");
    expect(error.message).not.toContain("apify_api_test_token");

    fetchMock.mockResolvedValueOnce(jsonResponse({}, 502));
    const second = await startActorRun({
      actorName: "harvestapi~linkedin-profile-comments",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    }).catch((e: Error) => e);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(second).toBeInstanceOf(ApifyError);
    if (second instanceof ApifyError) {
      expect(second.status).toBe(502);
      expect(second.retryable).toBe(false);
    }
  });

  it("maps a network failure to status null", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const error = await startActorRun({
      actorName: "harvestapi~linkedin-profile-comments",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApifyError);
    if (error instanceof ApifyError) {
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
    }
  });

  it("fails closed without a token", async () => {
    mockEnv.env.APIFY_TOKEN = undefined;
    const error = await getActorRun("RunAbc12345").catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApifyError);
    if (error instanceof ApifyError) {
      expect(error.errorType).toBe("not_configured");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("error classification", () => {
  it("flags plan limits", () => {
    expect(isApifyPlanLimitError(new ApifyError("x", 402, false, null))).toBe(
      true,
    );
    expect(
      isApifyPlanLimitError(
        new ApifyError("x", 402, false, "platform-usage-limit-exceeded"),
      ),
    ).toBe(true);
    expect(
      isApifyPlanLimitError(new ApifyError("x", 400, false, "invalid-input")),
    ).toBe(false);
  });

  it("treats too many runs at once as capacity, not a plan limit", () => {
    const memory = new ApifyError("x", 402, false, "actor-memory-limit-exceeded");
    expect(isApifyCapacityError(memory)).toBe(true);
    expect(isApifyPlanLimitError(memory)).toBe(false);
    expect(
      isApifyCapacityError(
        new ApifyError("Too many concurrent runs", 402, false, null),
      ),
    ).toBe(true);
    expect(isApifyCapacityError(new ApifyError("x", 402, false, null))).toBe(
      false,
    );
  });
});

describe("item-limit detection", () => {
  it("recognises the free-plan statusMessage and error row", () => {
    expect(isApifyItemLimitText("free user item limit exceeded")).toBe(true);
    expect(
      isApifyItemLimitText(
        "Free users are limited to 10 items per run. Please upgrade to a paid plan to scrape more items.",
      ),
    ).toBe(true);
    // harvestapi~linkedin-company-employees run log, production 2026-10-13.
    expect(
      isApifyItemLimitText("Free users are limited up to 25 items per run"),
    ).toBe(true);
    expect(isApifyItemLimitText("Profile not found")).toBe(false);
    expect(isApifyItemLimitText(null)).toBe(false);
  });

  it("reads only error rows (string error, no id)", () => {
    expect(apifyErrorItemText({ error: "limited" })).toBe("limited");
    expect(apifyErrorItemText({ id: "1", error: "x" })).toBeNull();
    expect(apifyErrorItemText({ id: "1" })).toBeNull();
    expect(apifyErrorItemText(["error"])).toBeNull();
    expect(apifyErrorItemText(null)).toBeNull();
  });
});

describe("getActorRun", () => {
  it("retries a 429 and then succeeds", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(
        jsonResponse({ data: { ...RUN, status: "SUCCEEDED" } }),
      );
    const pending = getActorRun("RunAbc12345");
    await vi.runAllTimersAsync();
    const run = await pending;
    expect(run.status).toBe("SUCCEEDED");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(callUrl(0).pathname).toBe("/v2/actor-runs/RunAbc12345");
  });

  it("does not retry a 404", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { type: "record-not-found", message: "nope" } },
        404,
      ),
    );
    const error = await getActorRun("RunAbc12345").catch((e: Error) => e);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(ApifyError);
    if (error instanceof ApifyError) {
      expect(error.status).toBe(404);
      expect(error.retryable).toBe(false);
      expect(error.errorType).toBe("record-not-found");
    }
  });

  it("rejects an unexpected response shape", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { ...RUN, status: "EXPLODED" } }),
    );
    const error = await getActorRun("RunAbc12345").catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApifyError);
    if (error instanceof ApifyError) {
      expect(error.errorType).toBe("invalid_response");
    }
  });
});

describe("abortActorRun", () => {
  it("treats 400 as already finished", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 400));
    await expect(abortActorRun("RunAbc12345")).resolves.toBeUndefined();
    expect(callUrl(0).pathname).toBe("/v2/actor-runs/RunAbc12345/abort");
  });
});

describe("getRunInput", () => {
  it("returns null on 404", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 404));
    await expect(getRunInput("RunAbc12345")).resolves.toBeNull();
  });
});

describe("getRunLog", () => {
  it("reads the run log as text, capped, asking for text/plain", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("line one\nFree users are limited up to 25 items per run", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      }),
    );
    await expect(getRunLog("RunAbc12345", { maxChars: 8 })).resolves.toBe(
      "line one",
    );
    expect(callUrl(0).pathname).toBe("/v2/actor-runs/RunAbc12345/log");
    expect(callHeaders(0).get("Accept")).toBe("text/plain");
  });

  it("returns null on 404", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(
      getRunLog("RunAbc12345", { maxChars: 100 }),
    ).resolves.toBeNull();
  });
});

describe("getDatasetItems", () => {
  it("reads every page with offset += limit even when a page is short", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse([{ id: "a" }], 200, { "X-Apify-Pagination-Total": "3" }),
      )
      .mockResolvedValueOnce(
        jsonResponse([{ id: "b" }, { id: "c" }], 200, {
          "X-Apify-Pagination-Total": "3",
        }),
      );
    const seen: string[] = [];
    let offset = 0;
    const limit = 2;
    for (;;) {
      const page = await getDatasetItems("DsQwe12345", { offset, limit });
      for (const item of page.items) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const id = item.id;
          if (typeof id === "string") seen.push(id);
        }
      }
      offset += limit;
      if (page.total === null || offset >= page.total) break;
    }
    expect(seen).toEqual(["a", "b", "c"]);
    expect(callUrl(0).searchParams.get("offset")).toBe("0");
    expect(callUrl(1).searchParams.get("offset")).toBe("2");
    expect(callUrl(0).searchParams.get("format")).toBe("json");
    expect(callUrl(0).searchParams.has("clean")).toBe(false);
  });

  it("rejects a non-array body", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ items: [] }));
    const error = await getDatasetItems("DsQwe12345", {
      offset: 0,
      limit: 10,
    }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApifyError);
  });
});
