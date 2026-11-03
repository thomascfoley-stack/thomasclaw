import type { RunReport } from "./context";
import type { SdrRunStatus } from "./types";

// Pure: a run's final status comes from what happened, never from the
// lane's say-so. Blocked (a control or a precondition stopped it) wins over
// failed (a step errored), and succeeded needs neither.
export function deriveRunStatus(
  report: Pick<RunReport, "blockedReason" | "errors">,
): Exclude<SdrRunStatus, "running"> {
  if (report.blockedReason) return "blocked";
  if (report.errors.length > 0) return "failed";
  return "succeeded";
}

// The lane's failure streak after a live run: failures count, blocked runs
// (a missing key, Monaco down, a pause) leave it alone because they resume
// on their own once the cause clears, and a success resets it.
export function nextFailureStreak(
  current: number,
  status: Exclude<SdrRunStatus, "running">,
): number {
  if (status === "failed") return current + 1;
  if (status === "succeeded") return 0;
  return current;
}
