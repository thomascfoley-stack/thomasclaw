import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { CRON_SECRET: "cron-secret" as string | undefined },
  publishSelfPost: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/qstash", () => ({
  publishSelfPost: mocks.publishSelfPost,
}));
vi.mock("~/server/clients/self-url", () => ({
  selfUrl: (path: string) => `https://app.test${path}`,
}));

import { HANDOFF_RUN_PATH, requestHandoffRun } from "./dispatch";

const fetchMock = vi.fn<typeof fetch>();
const body = { handoffId: "h1", segment: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.env.CRON_SECRET = "cron-secret";
  mocks.publishSelfPost.mockResolvedValue(false);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestHandoffRun", () => {
  it("goes through QStash when it is on, once per segment", async () => {
    mocks.publishSelfPost.mockResolvedValue(true);
    await expect(requestHandoffRun(body)).resolves.toBe("dispatched");
    expect(mocks.publishSelfPost).toHaveBeenCalledWith({
      path: HANDOFF_RUN_PATH,
      body,
      deduplicationId: "handoff:h1:1",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("otherwise calls this app with the server's own bearer", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));
    await expect(requestHandoffRun(body)).resolves.toBe("dispatched");

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`https://app.test${HANDOFF_RUN_PATH}`);
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer cron-secret",
    });
    expect(init?.body).toBe(JSON.stringify(body));
  });

  it("reads a closed handoff or a taken segment as refused", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await expect(requestHandoffRun(body)).resolves.toBe("refused");
    fetchMock.mockResolvedValue(new Response(null, { status: 409 }));
    await expect(requestHandoffRun(body)).resolves.toBe("refused");
  });

  it("fails on an error, a rejection, or no secret to sign with", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(requestHandoffRun(body)).resolves.toBe("failed");
    fetchMock.mockRejectedValue(new Error("timeout"));
    await expect(requestHandoffRun(body)).resolves.toBe("failed");

    fetchMock.mockClear();
    mocks.env.CRON_SECRET = undefined;
    await expect(requestHandoffRun(body)).resolves.toBe("failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
