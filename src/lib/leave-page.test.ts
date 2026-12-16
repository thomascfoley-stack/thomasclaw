// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveForLogin, setLeaving } from "./leave-page";

const replace = vi.fn();
const at = (pathname: string, search = "") =>
  vi.stubGlobal("location", { pathname, search, replace });

beforeEach(() => {
  replace.mockReset();
  setLeaving(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("leaving for the login page", () => {
  it("goes once, and comes back to the same place", () => {
    at("/dashboard/settings", "?tab=models");
    leaveForLogin();
    leaveForLogin();
    expect(replace.mock.calls).toEqual([
      ["/login?next=%2Fdashboard%2Fsettings%3Ftab%3Dmodels"],
    ]);
  });

  it("stays on the login page, and out of the way of logging out", () => {
    at("/login");
    leaveForLogin();
    at("/dashboard");
    setLeaving(true);
    leaveForLogin();
    expect(replace).not.toHaveBeenCalled();
  });
});
