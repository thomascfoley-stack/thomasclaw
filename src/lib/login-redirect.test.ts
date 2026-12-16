import { describe, expect, it } from "vitest";
import { loginPathWithNext, safeNextPath } from "./login-redirect";

describe("safeNextPath", () => {
  it("keeps paths on this site", () => {
    for (const path of [
      "/dashboard",
      "/dashboard/settings?tab=ai",
      "/dashboard/office/join/abc-123#top",
    ]) {
      expect(safeNextPath(path)).toBe(path);
    }
  });

  it("refuses anything a browser would read as another site", () => {
    for (const path of [
      "//evil.com",
      "https://evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "",
      null,
      undefined,
    ]) {
      expect(safeNextPath(path)).toBe("/dashboard");
    }
  });

  it("survives the round trip through the login address", () => {
    const path = "/dashboard/settings?tab=ai";
    const next = new URL(loginPathWithNext(path), "https://claw.test");
    expect(safeNextPath(next.searchParams.get("next"))).toBe(path);
  });
});
