import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";
import { createInstanceInput } from "~/server/api/routers/trustclaw/createInstance.schema";
import { parseTrpcError } from "./errors";

const failure = (message: string, data: object) =>
  new TRPCClientError(message, {
    result: { error: { message, code: -32600, data } },
  } as never);

describe("parseTrpcError", () => {
  it("shows a rejected input as a sentence, not as validation JSON", () => {
    const { error } = createInstanceInput.safeParse({ anthropicModel: "kimi" });
    const toast = parseTrpcError(
      failure(error!.message, {
        code: "BAD_REQUEST",
        zodError: error!.flatten(),
      }),
    );
    expect(toast.title).toBe(
      "That model isn't available. Refresh the page and pick another.",
    );
  });

  it("keeps the server's own message otherwise", () => {
    const message = "OpenAI rejected this API key.";
    expect(
      parseTrpcError(failure(message, { code: "BAD_REQUEST", zodError: null }))
        .title,
    ).toBe(message);
  });

  it("doesn't show a message too long to read, or claim anyone was told", () => {
    const page = "<!doctype html>".repeat(40);
    const { title } = parseTrpcError(
      failure(page, { code: "BAD_REQUEST", zodError: null }),
    );
    expect(title).toContain("Check what you entered");
    expect(parseTrpcError(new Error("boom")).title).toBe(
      "Something went wrong. Please try again.",
    );
  });
});
