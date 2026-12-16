import { TRPCClientError } from "@trpc/client";
import type { InferrableClientTypes } from "@trpc/server/unstable-core-do-not-import";
import { leaveForLogin } from "~/lib/leave-page";

const CODE_DESCRIPTIONS: Record<string, string> = {
  BAD_REQUEST: "That didn't work. Check what you entered and try again.",
  UNAUTHORIZED: "Please log in again",
  FORBIDDEN: "You don't have permission to do this",
  NOT_FOUND: "The requested resource was not found",
  CONFLICT: "This resource already exists",
  TOO_MANY_REQUESTS: "Please wait a moment and try again",
  TIMEOUT: "The request timed out - please try again",
  INTERNAL_SERVER_ERROR: "Something went wrong on our end",
};

export function isTrpcError(
  error: unknown,
): error is TRPCClientError<InferrableClientTypes> {
  return error instanceof TRPCClientError;
}

// A rejected input arrives with the raw validation JSON as its message; the
// readable sentences are in data.zodError (the errorFormatter in trpc.ts).
function firstInputError(data: unknown): string | undefined {
  const zodError = (data as { zodError?: unknown } | undefined)?.zodError as
    | { formErrors?: string[]; fieldErrors?: Record<string, string[]> }
    | null
    | undefined;
  if (!zodError) return undefined;
  return (
    Object.values(zodError.fieldErrors ?? {}).flat()[0] ??
    zodError.formErrors?.[0] ??
    "Something you entered isn't valid. Check it and try again."
  );
}

export function parseTrpcError(error: unknown): {
  title: string;
  description?: string;
} {
  const defaultMessage = "Something went wrong. Please try again.";

  if (isTrpcError(error)) {
    const inputError = firstInputError(error.data);
    if (inputError) return { title: inputError };

    const code = (error.data as Record<string, unknown> | undefined)?.code as
      | string
      | undefined;
    // Prefer the server's own message - our procedures throw user-facing
    // messages (e.g. "Anthropic rejected this API key", "out of credits").
    // Fall back to a code-based generic only when there's no useful message.
    const serverMessage =
      typeof error.message === "string" ? error.message.trim() : "";
    if (serverMessage && serverMessage !== code && serverMessage.length <= 300) {
      return { title: serverMessage };
    }
    const friendlyTitle =
      (code ? CODE_DESCRIPTIONS[code] : undefined) ?? defaultMessage;

    return { title: friendlyTitle };
  }

  return { title: defaultMessage };
}

// Only the missing session answers this way (authMiddleware in trpc.ts).
export function isSignedOutError(error: unknown): boolean {
  if (!isTrpcError(error)) return false;
  const code = (error.data as Record<string, unknown> | undefined)?.code;
  return code === "UNAUTHORIZED";
}

// An expired session means every subsequent call fails too - "Please log in
// again" alone strands the user, so send them to /login with a deep link back.
export function redirectToLoginOnUnauthorized(error: unknown) {
  if (typeof window === "undefined" || !isSignedOutError(error)) return;
  // Brief pause so the toast is readable before the full-page navigation.
  setTimeout(leaveForLogin, 1500);
}
