/* eslint-disable no-console -- these lines are the point, and only run in development */
import type { LoggerLinkOptions } from "@trpc/client";
import type { AppRouter } from "~/server/api/root";

type Call = Parameters<
  NonNullable<LoggerLinkOptions<AppRouter>["logger"]>
>[0];

// The development console line for a call: what ran, how long it took and why
// it failed. Never the input or the answer, which hold whatever was typed, API
// keys included.
export function logCall(call: Call) {
  const name = `${call.type} #${call.id} ${call.path}`;
  if (call.direction === "up") {
    console.log(`>> ${name}`);
    return;
  }
  const line = `<< ${name} ${call.elapsedMs}ms`;
  if (call.result instanceof Error) {
    console.error(`${line} failed: ${call.result.message}`);
  } else {
    console.log(line);
  }
}
