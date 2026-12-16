// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/settings",
  useSearchParams: () => new URLSearchParams("tab=models"),
}));

import { RedirectToLogin } from "./redirect-to-login";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RedirectToLogin", () => {
  // Through the router, this signed-out page came back after sign-in.
  it("leaves with a real page load and remembers the page", () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { replace });
    render(<RedirectToLogin />);
    expect(replace).toHaveBeenCalledWith(
      "/login?next=%2Fdashboard%2Fsettings%3Ftab%3Dmodels",
    );
  });
});
