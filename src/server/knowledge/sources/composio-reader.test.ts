import { describe, expect, it } from "vitest";
import { isRateLimitMessage } from "./composio-reader";

describe("isRateLimitMessage", () => {
  it("recognises provider rate limits", () => {
    expect(isRateLimitMessage('{"ok":false,"error":"ratelimited"}')).toBe(true);
    expect(isRateLimitMessage("429 Too Many Requests")).toBe(true);
    expect(isRateLimitMessage("rate_limited")).toBe(true);
  });

  it("leaves other rejections alone", () => {
    expect(isRateLimitMessage('{"ok":false,"error":"not_in_channel"}')).toBe(
      false,
    );
    expect(isRateLimitMessage("channel_not_found")).toBe(false);
  });
});
