import { TRPCClientError } from "@trpc/client";
import { afterEach, expect, it, vi } from "vitest";
import { logCall } from "./log-call";

afterEach(() => vi.restoreAllMocks());

it("names the call and its error, never what was typed", () => {
  const lines: string[] = [];
  const record = (...args: unknown[]) => void lines.push(JSON.stringify(args));
  vi.spyOn(console, "log").mockImplementation(record);
  vi.spyOn(console, "error").mockImplementation(record);

  const call = {
    id: 7,
    type: "mutation" as const,
    path: "trustclaw.setAnthropicApiKey",
    input: { apiKey: "sk-ant-typed-by-hand" },
    context: {},
    signal: null,
  };
  logCall({ ...call, direction: "up" });
  logCall({
    ...call,
    direction: "down",
    elapsedMs: 12,
    result: new TRPCClientError("Anthropic rejected this API key."),
  });

  const output = lines.join("\n");
  expect(output).toContain("trustclaw.setAnthropicApiKey");
  expect(output).toContain("Anthropic rejected this API key.");
  expect(output).not.toContain("sk-ant-typed-by-hand");
});
