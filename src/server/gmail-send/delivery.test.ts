import { describe, expect, it } from "vitest";
import { ProviderDeadlineError } from "~/server/clients/provider-budget";
import { classifyRefusal, classifyThrown } from "./delivery";

function named(name: string, cause?: { status: number }): Error {
  const error = new Error("synthetic", cause ? { cause } : undefined);
  error.name = name;
  return error;
}

describe("classifyRefusal", () => {
  it("treats definite Gmail refusals as not sent", () => {
    for (const text of [
      "Request failed with status code 404",
      '{"error":{"code":400,"message":"Invalid To header"}}',
      "Requested entity was not found.",
      "Insufficient Permission",
      "Rate limit exceeded",
      "No connected account found",
    ]) {
      expect(classifyRefusal(text), text).toBe("not_sent");
    }
  });

  it("treats timeouts, server errors, mixed signals and silence as unknown", () => {
    for (const text of [
      "Request timed out",
      "502 Bad Gateway",
      "Backend Error",
      "Internal error while sending (400 retried)",
      "socket hang up",
      "Something odd happened",
      "",
      null,
      undefined,
    ]) {
      expect(classifyRefusal(text), String(text)).toBe("unknown");
    }
  });
});

describe("classifyThrown", () => {
  it("is not sent only when the request provably never ran", () => {
    expect(classifyThrown(named("ComposioToolNotFoundError"))).toBe("not_sent");
    expect(classifyThrown(named("ZodError"))).toBe("not_sent");
    expect(
      classifyThrown(named("ComposioToolExecutionError", { status: 400 })),
    ).toBe("not_sent");
  });

  it("is unknown for deadlines, server errors and anything unrecognised", () => {
    expect(classifyThrown(new ProviderDeadlineError())).toBe("unknown");
    expect(
      classifyThrown(named("ComposioToolExecutionError", { status: 503 })),
    ).toBe("unknown");
    expect(
      classifyThrown(named("ComposioToolExecutionError", { status: 408 })),
    ).toBe("unknown");
    expect(classifyThrown(named("ComposioToolExecutionError"))).toBe("unknown");
    expect(classifyThrown(new TypeError("fetch failed"))).toBe("unknown");
  });
});
