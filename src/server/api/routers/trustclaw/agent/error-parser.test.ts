import { TRPCError } from "@trpc/server";
import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";
import { parseAgentError } from "./error-parser";

const FALLBACK = "Something went wrong. Please try again.";

// The AI SDK's APICallError carries the provider's raw JSON on .responseBody.
function apiCallError(message: string, responseBody: string): Error {
  return Object.assign(new Error(message), { responseBody });
}

describe("parseAgentError", () => {
  it("passes our own TRPCError messages through verbatim", () => {
    const error = new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Set your Composio API key in Settings",
    });
    expect(parseAgentError(error)).toBe("Set your Composio API key in Settings");
  });

  describe("out of credits", () => {
    it.each([
      "insufficient balance",
      "exceeded_current_quota",
      "insufficient_quota",
      "out of credits",
      "Your credit balance is too low",
      "insufficient_funds",
    ])("maps %s (no response body) to the Anthropic credits message", (text) => {
      expect(parseAgentError(new Error(text))).toContain(
        "out of API credits",
      );
      expect(parseAgentError(new Error(text))).toContain(
        "console.anthropic.com",
      );
    });

    it("points at the model's own provider when the error came from one", () => {
      const error = apiCallError(
        "API call failed",
        '{"error":{"message":"Insufficient Balance"}}',
      );
      expect(parseAgentError(error)).toContain(
        "account with this model's provider is out of credit",
      );
    });

    const quota =
      '{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","code":"credit_balance_exhausted"}}';

    it("is still found after the SDK gave up retrying", () => {
      const lastError = apiCallError("You exceeded your current quota", quota);
      const error = new RetryError({
        message: "Failed after 5 attempts",
        reason: "maxRetriesExceeded",
        errors: [lastError],
      });
      expect(parseAgentError(error)).toContain("out of credit");
    });

    it("is found in an error sent mid-stream, which is not an Error", () => {
      expect(parseAgentError(JSON.parse(quota))).toContain("out of credit");
    });

    it("is not what Gemini's rate limit means, despite its wording", () => {
      const error = apiCallError(
        "You exceeded your current quota",
        '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. Please retry in 34s.","status":"RESOURCE_EXHAUSTED"}}',
      );
      expect(parseAgentError(error)).toContain("limiting this key");
    });
  });

  describe("rate limits", () => {
    it.each(["rate limit exceeded", "rate-limit hit", "HTTP 429", "Too Many Requests"])(
      "says who is limiting: %s",
      (text) => {
        expect(parseAgentError(apiCallError(text, `{"error":"${text}"}`))).toBe(
          "Your AI provider is limiting this key. Wait a moment and try again.",
        );
        // Composio's and others' errors carry no model response.
        expect(parseAgentError(new Error(text))).toBe(
          "A connected service is limiting requests. Wait a moment and try again.",
        );
      },
    );
  });

  describe("Composio embedded JSON errors", () => {
    it("prefers suggested_fix when present", () => {
      const error = new Error(
        'Composio error: 400 {"error":{"message":"No connected account","suggested_fix":"Reconnect your Gmail account in the dashboard"}}',
      );
      expect(parseAgentError(error)).toBe(
        "Reconnect your Gmail account in the dashboard",
      );
    });

    it("falls back to error.message when there is no suggested_fix", () => {
      const error = new Error(
        'Composio error: 404 {"error":{"message":"Toolkit not found"}}',
      );
      expect(parseAgentError(error)).toBe("Toolkit not found");
    });

    it("ignores unparseable JSON after a status code", () => {
      const error = new Error("failed: 500 {not-json");
      expect(parseAgentError(error)).toBe(FALLBACK);
    });
  });

  describe("a refused key", () => {
    const refusal = (url: string, statusCode: number, message: string) =>
      new APICallError({
        message,
        url,
        requestBodyValues: {},
        statusCode,
        responseBody: JSON.stringify({ error: { message } }),
      });

    it.each([
      ["https://api.openai.com/v1/responses", 401, "Incorrect API key provided: sk-abc", "OpenAI"],
      ["https://api.deepseek.com/v1/chat/completions", 401, "Authentication Fails", "DeepSeek"],
      ["https://api.anthropic.com/v1/messages", 401, "invalid x-api-key", "Anthropic"],
      ["https://generativelanguage.googleapis.com/v1beta/models/g:streamGenerateContent", 400, "API key not valid. Please pass a valid API key.", "Google"],
      ["https://generativelanguage.googleapis.com/v1beta/models/g:streamGenerateContent", 403, "Your API key was reported as leaked.", "Google"],
      ["https://api.x.ai/v1/chat/completions", 400, "Incorrect API key provided: xx", "xAI"],
      ["https://models.example.com/v1", 401, "no", "Your AI provider"],
    ])("names who refused it: %s %s", (url, status, message, provider) => {
      expect(parseAgentError(refusal(url, status, message))).toBe(
        `${provider} refused your API key. Replace it in Settings, then try again.`,
      );
    });

    it("is not what every 400 and 403 means", () => {
      const country = "Country, region, or territory not supported";
      const url = "https://api.openai.com/v1/responses";
      expect(parseAgentError(refusal(url, 403, country))).toBe(country);
      expect(parseAgentError(refusal(url, 400, "Bad tool schema"))).toBe(
        "Bad tool schema",
      );
    });

    it("is not what an empty balance means", () => {
      expect(
        parseAgentError(
          refusal("https://api.x.ai/v1", 403, "Your API key is out of credits"),
        ),
      ).toContain("out of credit");
    });
  });

  it("maps rejected Anthropic API keys to the settings hint", () => {
    expect(parseAgentError(new Error("invalid x-api-key"))).toContain(
      "Anthropic API key was rejected",
    );
    expect(
      parseAgentError(new Error("401 invalid_api_key: bad key")),
    ).toContain("Anthropic API key was rejected");
  });

  it("maps unknown-model errors to the model picker hint", () => {
    expect(parseAgentError(new Error("not_found_error: model x"))).toContain(
      "isn't available on your Anthropic account",
    );
    expect(parseAgentError(new Error("model_not_found"))).toContain(
      "isn't available on your Anthropic account",
    );
  });

  describe("provider response bodies", () => {
    it("surfaces error.message from an OpenAI-shaped body", () => {
      const error = apiCallError(
        "API call failed",
        '{"error":{"message":"The model is overloaded, retry shortly","type":"server_error"}}',
      );
      expect(parseAgentError(error)).toBe(
        "The model is overloaded, retry shortly",
      );
    });

    it("surfaces the top-level message when error is a string (Moonshot 404s)", () => {
      const error = apiCallError(
        "API call failed",
        '{"error":"NotFound","message":"the requested resource does not exist"}',
      );
      expect(parseAgentError(error)).toBe(
        "the requested resource does not exist",
      );
    });

    it("ignores a body without any usable message", () => {
      const error = apiCallError("API call failed", '{"status":500}');
      expect(parseAgentError(error)).toBe(FALLBACK);
    });

    it("ignores a non-JSON body", () => {
      const error = apiCallError("API call failed", "<html>502</html>");
      expect(parseAgentError(error)).toBe(FALLBACK);
    });
  });

  it("falls back to the generic message for unknown errors", () => {
    expect(parseAgentError(new Error("ECONNRESET"))).toBe(FALLBACK);
    expect(parseAgentError("plain string failure")).toBe(FALLBACK);
    expect(parseAgentError(undefined)).toBe(FALLBACK);
  });
});
