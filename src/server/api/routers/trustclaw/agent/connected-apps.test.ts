import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  hasComposioKey: vi.fn(),
  getComposioForInstance: vi.fn(),
  create: vi.fn(),
}));
vi.mock("~/server/clients/composio", () => ({
  hasComposioKey: mocks.hasComposioKey,
  getComposioForInstance: mocks.getComposioForInstance,
}));

import { loadConnectedApps } from "./connected-apps";

// The Composio client's API errors carry the HTTP status.
const apiError = (status: number) =>
  Object.assign(
    new Error(`${status} {"error":{"message":"Invalid API key"}}`),
    {
      status,
    },
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.hasComposioKey.mockReset().mockReturnValue(true);
  mocks.create.mockReset().mockResolvedValue({
    tools: () => Promise.resolve({ GMAIL_FETCH: {} }),
  });
  mocks.getComposioForInstance.mockReset().mockResolvedValue({
    client: { create: mocks.create },
    composioUserId: "user_1",
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("loadConnectedApps", () => {
  it("returns the tools when Composio answers", async () => {
    expect(await loadConnectedApps("inst_1", "stored")).toEqual({
      tools: { GMAIL_FETCH: {} },
      problem: null,
    });
  });

  it("has nothing to report without a key", async () => {
    mocks.hasComposioKey.mockReturnValue(false);

    expect(await loadConnectedApps("inst_1", null)).toEqual({
      tools: {},
      problem: null,
    });
    expect(mocks.getComposioForInstance).not.toHaveBeenCalled();
  });

  it("names the Composio key when it is turned away", async () => {
    mocks.create.mockRejectedValue(apiError(401));

    const { tools, problem } = await loadConnectedApps("inst_1", "stored");

    expect(tools).toEqual({});
    expect(problem).toContain("Composio didn't accept your Composio key");
    expect(problem).toContain("Settings");
  });

  it("doesn't send the user to Settings over a key that isn't theirs", async () => {
    mocks.create.mockRejectedValue(apiError(401));

    const { problem } = await loadConnectedApps("inst_1", null);

    expect(problem).toContain("this site's key");
    expect(problem).not.toContain("Settings");
  });

  it("says it isn't responding in an outage", async () => {
    mocks.create.mockRejectedValue(apiError(500));

    const { problem } = await loadConnectedApps("inst_1", "stored");

    expect(problem).toContain("isn't responding");
  });

  it("passes on our own sentence about a key that can't be read", async () => {
    mocks.getComposioForInstance.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Re-enter it in Settings.",
      }),
    );

    const { problem } = await loadConnectedApps("inst_1", "stored");

    expect(problem).toContain("Re-enter it in Settings.");
  });

  it("stops waiting for a Composio that never answers", async () => {
    vi.useFakeTimers();
    mocks.create.mockReturnValue(new Promise(() => undefined));

    const loading = loadConnectedApps("inst_1", "stored");
    await vi.advanceTimersByTimeAsync(20_000);

    expect((await loading).problem).toContain("isn't responding");
  });
});
