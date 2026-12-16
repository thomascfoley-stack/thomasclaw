// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: { signOut: mocks.signOut },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.toast,
}));

import { logOut } from "./log-out";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("location", { replace: mocks.replace });
  sessionStorage.setItem("trustclaw-draft:chat", "a private draft");
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("logging out", () => {
  it("leaves nothing for the next person and loads the login page afresh", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    await logOut();
    expect(sessionStorage).toHaveLength(0);
    expect(mocks.replace).toHaveBeenCalledWith("/login");
  });

  it("says so and stays when the session couldn't be ended", async () => {
    mocks.signOut.mockResolvedValueOnce({ error: { status: 500 } });
    await logOut();
    mocks.signOut.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await logOut();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(sessionStorage).toHaveLength(1);
  });
});
