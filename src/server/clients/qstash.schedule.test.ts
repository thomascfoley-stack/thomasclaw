import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    QSTASH_TOKEN: "qstash_test_token" as string | undefined,
    NEXT_PUBLIC_APP_URL: "https://claw.example.com" as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

const mockDb = vi.hoisted(() => ({
  db: {
    cronJob: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}));
vi.mock("~/server/clients/db", () => mockDb);

import { scheduleNextFire } from "./qstash";

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

function jsonResponse(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function publishCalls(): Headers[] {
  return fetchMock.mock.calls
    .filter(([input, init]) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      return url.includes("/v2/publish/") && init?.method === "POST";
    })
    .map(([, init]) => new Headers(init?.headers));
}

const NEXT = new Date("2026-11-03T14:10:00.000Z");

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mockDb.db.cronJob.findUnique.mockReset();
  mockDb.db.cronJob.update.mockReset();
  mockDb.db.cronJob.update.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scheduleNextFire", () => {
  it("re-publishes the same fire after cancelling it, without a deduplication id", async () => {
    // First call: nothing pending yet. Second call (a manual run finishing):
    // the first message is pending, gets cancelled, and the same minute is
    // published again.
    mockDb.db.cronJob.findUnique
      .mockResolvedValueOnce({ qstashMessageId: null })
      .mockResolvedValueOnce({ enabled: true })
      .mockResolvedValueOnce({ qstashMessageId: "msg_1" })
      .mockResolvedValueOnce({ enabled: true });
    fetchMock.mockImplementation(async (_input, init) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 200 })
        : jsonResponse({ messageId: `msg_${fetchMock.mock.calls.length}` }),
    );

    await scheduleNextFire("job_1", NEXT);
    await scheduleNextFire("job_1", NEXT);

    const publishes = publishCalls();
    expect(publishes).toHaveLength(2);
    for (const headers of publishes) {
      expect(headers.get("Upstash-Deduplication-Id")).toBeNull();
      expect(headers.get("Upstash-Not-Before")).toBe(
        String(Math.floor(NEXT.getTime() / 1000)),
      );
    }
    const deletes = fetchMock.mock.calls.filter(
      ([, init]) => init?.method === "DELETE",
    );
    expect(deletes).toHaveLength(1);
  });
});
