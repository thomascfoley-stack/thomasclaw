import { describe, expect, it } from "vitest";
import { macAppPlace } from "./mac-app";

const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Safari/605.1.15";
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
const FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:150.0) Gecko/20100101 Firefox/150.0";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

const place = (userAgent: string, standalone = false, maxTouchPoints = 0) =>
  macAppPlace({ userAgent, standalone, maxTouchPoints });

describe("macAppPlace", () => {
  it("knows when it is already running as the app", () => {
    expect(place(SAFARI, true)).toBe("in_app");
  });

  it("tells Safari on a Mac apart from other Mac browsers", () => {
    expect(place(SAFARI)).toBe("safari_mac");
    expect(place(CHROME)).toBe("other_browser_mac");
    expect(place(FIREFOX)).toBe("other_browser_mac");
  });

  it("does not take an iPad or a PC for a Mac", () => {
    expect(place(SAFARI, false, 5)).toBe("not_mac");
    expect(place(WINDOWS)).toBe("not_mac");
  });
});
