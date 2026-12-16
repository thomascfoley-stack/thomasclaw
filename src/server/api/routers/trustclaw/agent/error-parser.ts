import { TRPCError } from "@trpc/server";
import { RetryError } from "ai";
import { z } from "zod";

const composioApiErrorSchema = z
  .object({
    error: z
      .object({
        message: z.string().optional(),
        suggested_fix: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

// OpenAI-compatible providers (DeepSeek, Moonshot, OpenRouter, OpenAI) return
// errors as { error: { message, type } } - sometimes with a top-level message
// too (Moonshot 404s set error to a string plus a separate message).
const providerErrorSchema = z
  .object({
    error: z
      .union([
        z.object({ message: z.string().optional() }).passthrough(),
        z.string(),
      ])
      .optional(),
    message: z.string().optional(),
  })
  .passthrough();

// The AI SDK's APICallError carries the provider's raw response on .responseBody.
const apiCallErrorSchema = z
  .object({ responseBody: z.string().optional() })
  .passthrough();

function providerMessageFromBody(body: string): string | null {
  try {
    const json: unknown = JSON.parse(body);
    const parsed = providerErrorSchema.safeParse(json);
    if (!parsed.success) return null;
    const e = parsed.data.error;
    if (e && typeof e === "object" && e.message) return e.message;
    if (parsed.data.message) return parsed.data.message;
    return null;
  } catch {
    return null;
  }
}

// Out of credit, a suspended account or a spending limit, across providers.
// Not "exceeded your current quota": Gemini says that for a rate limit too.
export const OUT_OF_CREDIT =
  /insufficient balance|exceeded_current_quota|insufficient_quota|credit_balance_exhausted|(?:spend|usage)_limit_exceeded|out of credits|credits are depleted|credit balance|insufficient_funds/i;

export function parseAgentError(error: unknown): string {
  // After retries the provider's answer is on the last attempt's error.
  if (RetryError.isInstance(error)) return parseAgentError(error.lastError);

  // Our own precondition errors ("Set your Composio API key in Settings",
  // "Add your Anthropic API key first") are written for display - pass them
  // through instead of flattening to the generic fallback.
  if (error instanceof TRPCError && error.message) {
    return error.message;
  }

  const raw = error instanceof Error ? error.message : String(error);

  // OpenAI-compatible providers (every model but Claude) put the real
  // error on the AI SDK error's .responseBody, not the message.
  // One that arrives mid-stream is that body itself, already parsed.
  const body =
    error !== null && typeof error === "object" && !(error instanceof Error)
      ? JSON.stringify(error)
      : (apiCallErrorSchema.safeParse(error).data?.responseBody ?? null);
  const haystack = body ? `${raw} ${body}` : raw;

  if (OUT_OF_CREDIT.test(haystack)) {
    // A response body means an OpenAI-compatible provider, not Anthropic.
    if (body) {
      return "Your account with this model's provider is out of credit or at its spending limit. Add credit or raise the limit there, then try again.";
    }
    return "Your Anthropic account is out of API credits. Add billing/credits at console.anthropic.com (this is separate from a Claude.ai subscription), then try again.";
  }

  if (/rate.?limit|429|too many requests/i.test(haystack)) {
    // Without a provider's answer it was something else, such as Composio.
    return `${body ? "Your AI provider is limiting this key" : "A connected service is limiting requests"}. Wait a moment and try again.`;
  }

  // Composio tool errors embed "<status> {json}" in the message.
  const jsonMatch = /\d{3}\s*(\{.*\})/.exec(raw);
  if (jsonMatch?.[1]) {
    try {
      const rawJson: unknown = JSON.parse(jsonMatch[1]);
      const parsed = composioApiErrorSchema.safeParse(rawJson);
      if (parsed.success) {
        if (parsed.data.error?.suggested_fix) {
          return parsed.data.error.suggested_fix;
        }
        if (parsed.data.error?.message) {
          return parsed.data.error.message;
        }
      }
    } catch {
      // Fall through
    }
  }

  if (raw.includes("invalid x-api-key") || raw.includes("invalid_api_key")) {
    return "Your Anthropic API key was rejected - double-check it in Settings → Anthropic API key.";
  }

  if (raw.includes("not_found_error") || raw.includes("model_not_found")) {
    return "That model isn't available on your Anthropic account - pick a different one in Settings.";
  }

  // A clean message from the provider's response body beats a generic fallback.
  if (body) {
    const msg = providerMessageFromBody(body);
    if (msg && /[a-z]/i.test(msg)) return msg;
  }

  return "Something went wrong. Please try again.";
}
