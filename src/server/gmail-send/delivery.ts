import { ProviderDeadlineError } from "~/server/clients/provider-budget";

// After a send call, did the mail provably NOT go out ("not_sent", the user
// may try again) or might it have ("unknown", never retried)? Anything not
// recognised as a definite refusal is unknown.
export type Delivery = "not_sent" | "unknown";

// Timeouts, server errors and network failures: the provider may have acted.
const AMBIGUOUS =
  /time[d\s-]*out|deadline|ETIMEDOUT|ECONNRESET|socket|network|fetch failed|temporar|unavailable|internal|backend error|gateway|upstream|\b(408|5\d\d)\b/i;
// Definite refusals: Gmail rejected the request before sending anything.
const REFUSED =
  /\b(400|401|403|404|429)\b|not ?found|invalid|unauthori[sz]ed|forbidden|permission|insufficient|no connected account|not connected|rate ?limit|quota|recipient address required|precondition/i;

export function classifyRefusal(text: string | null | undefined): Delivery {
  if (!text) return "unknown";
  if (AMBIGUOUS.test(text)) return "unknown";
  return REFUSED.test(text) ? "not_sent" : "unknown";
}

// Errors the Composio SDK raises before it sends the execute request (input
// validation, tool lookup, version check) and our own slug check.
const BEFORE_REQUEST = new Set([
  "ZodError",
  "ValidationError",
  "ComposioToolNotFoundError",
  "ComposioToolVersionRequiredError",
  "ComposioCustomToolsNotInitializedError",
]);

function httpStatus(value: Error["cause"]): number | null {
  if (typeof value !== "object" || value === null) return null;
  if ("status" in value && typeof value.status === "number") {
    return value.status;
  }
  return null;
}

export function classifyThrown(error: Error): Delivery {
  if (error instanceof ProviderDeadlineError) return "unknown";
  if (BEFORE_REQUEST.has(error.name)) return "not_sent";
  // Composio's API answered the execute request with a client error: it
  // refused to run the tool.
  const status = httpStatus(error.cause);
  if (status !== null && status >= 400 && status < 500 && status !== 408) {
    return "not_sent";
  }
  return "unknown";
}
