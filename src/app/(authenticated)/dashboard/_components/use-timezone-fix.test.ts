// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  timezone: "UTC",
  browser: vi.fn<() => string | null>(),
  save: vi.fn(),
  utils: { trustclaw: { getInstance: { invalidate: vi.fn() } } },
}));
vi.mock("./browser-timezone", () => ({ browserTimezone: mocks.browser }));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => mocks.utils,
    trustclaw: {
      getInstance: {
        useQuery: () => ({
          data: { timezone: mocks.timezone, instance: { userId: "ada" } },
        }),
      },
      updateSettings: { useMutation: () => ({ mutateAsync: mocks.save }) },
    },
  },
}));

import { useTimezoneFix } from "./use-timezone-fix";

const KEY = "trustclaw-timezone-checked:ada";
const visit = () => renderHook(() => useTimezoneFix()).unmount();

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mocks.timezone = "UTC";
  mocks.browser.mockReturnValue("America/Los_Angeles");
  mocks.save.mockResolvedValue({});
});

afterEach(cleanup);

describe("useTimezoneFix", () => {
  it("moves an account off the default UTC, once", () => {
    visit();
    expect(mocks.save).toHaveBeenCalledWith({
      timezone: "America/Los_Angeles",
    });
    // Still UTC on the next visit: that is the person's own choice now.
    visit();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("keeps a zone that was already chosen, and a later change to UTC", () => {
    mocks.timezone = "Asia/Tokyo";
    visit();
    mocks.timezone = "UTC";
    visit();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("does nothing when this browser is on UTC too", () => {
    mocks.browser.mockReturnValue(null);
    visit();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("tries again on the next visit when saving failed", async () => {
    mocks.save.mockRejectedValueOnce(new Error("offline"));
    visit();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    visit();
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });
});
