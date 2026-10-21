import { TRPCClientError } from "@trpc/client";
import type { AppRouter } from "~/server/api/root";

export const ASSISTANT_DISABLED_MESSAGE =
  "The Assistant isn't enabled for this account.";

function trpcCode(error: unknown): string | null {
  if (!(error instanceof TRPCClientError)) return null;
  const typed = error as TRPCClientError<AppRouter>;
  return typed.data?.code ?? null;
}

export function isUnauthorized(error: unknown): boolean {
  return trpcCode(error) === "UNAUTHORIZED";
}

// Plain sentence for an error from a tRPC call.
export function errorMessage(error: unknown): string {
  const code = trpcCode(error);
  if (code === "FORBIDDEN") return ASSISTANT_DISABLED_MESSAGE;
  if (code === "UNAUTHORIZED") return "Your session ended. Sign in again.";
  if (error instanceof Error && error.message)
    return error.message.slice(0, 200);
  return "Something went wrong. Try again.";
}
