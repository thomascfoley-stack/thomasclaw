import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { EXPO_ACCESS_TOKEN: undefined as string | undefined },
  fetch: vi.fn(),
}));
vi.mock("~/env", () => ({ env: mocks.env }));

import { sendExpoPush } from "./expo-push";

const message = {
  to: "ExponentPushToken[abcdefghijklmnop]",
  title: "Your daily brief is ready",
  body: "Open your Assistant to read it.",
  data: { url: "/" },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.env.EXPO_ACCESS_TOKEN = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendExpoPush", () => {
  it("maps tickets to outcomes, DeviceNotRegistered included", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({
        data: [
          { status: "ok", id: "t1" },
          {
            status: "error",
            message: "not registered",
            details: { error: "DeviceNotRegistered" },
          },
          {
            status: "error",
            message: "rate",
            details: { error: "MessageRateExceeded" },
          },
        ],
      }),
    );

    expect(await sendExpoPush([message, message, message])).toEqual([
      "sent",
      "unregistered",
      "failed",
    ]);
  });

  it("sends the access token only when one is set", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({ data: [{ status: "ok", id: "t1" }] }),
    );
    await sendExpoPush([message]);
    let init = mocks.fetch.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).not.toHaveProperty("Authorization");

    mocks.env.EXPO_ACCESS_TOKEN = "expo-token";
    await sendExpoPush([message]);
    init = mocks.fetch.mock.calls[1]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ Authorization: "Bearer expo-token" });
  });

  it("never throws: a failed request marks the batch failed", async () => {
    mocks.fetch.mockRejectedValue(new Error("network"));
    expect(await sendExpoPush([message, message])).toEqual([
      "failed",
      "failed",
    ]);

    mocks.fetch.mockResolvedValue(new Response("nope", { status: 500 }));
    expect(await sendExpoPush([message])).toEqual(["failed"]);
  });

  it("batches at 100 messages per request", async () => {
    mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
      const batch = JSON.parse(init.body as string) as unknown[];
      return Response.json({
        data: batch.map((_, i) => ({ status: "ok", id: `t${i}` })),
      });
    });
    const outcomes = await sendExpoPush(
      Array.from({ length: 150 }, () => message),
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(outcomes).toHaveLength(150);
  });
});
