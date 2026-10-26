import "server-only";

// Apify refusing to start runs (production 2026-10-22: HTTP 402, the
// account's monthly usage limit). runs.ts fails each refused run with
// "apify_plan_limit" before it gets an Apify run id; finalize stamps the scan
// with a readable error so the Radar page and Slack say why scans fail.
// Pure: no db, no env.

export const APIFY_PLAN_LIMIT = "apify_plan_limit";

const SCAN_ERROR = /^apify_plan_limit(?::\s*([\s\S]*))?$/;

// Runs Apify refused at start: failed with the plan-limit code and never got
// an Apify run id (a run that stopped on a plan limit after starting has one,
// and a truncated roster run is "processed", not failed).
export function countPlanRefusedRuns(
  runs: ReadonlyArray<{
    status: string;
    error: string | null;
    apifyRunId: string | null;
  }>,
): number {
  return runs.filter(
    (r) =>
      r.status === "failed" &&
      r.error === APIFY_PLAN_LIMIT &&
      r.apifyRunId === null,
  ).length;
}

export function planLimitScanError(refused: number): string {
  const runs = refused === 1 ? "1 run" : `${refused} runs`;
  return `${APIFY_PLAN_LIMIT}: Apify refused to start ${runs} (monthly usage limit)`;
}

export function isPlanLimitScanError(error: string | null): boolean {
  return error !== null && SCAN_ERROR.test(error.trim());
}

// The readable part of a plan-limit scan error, null for any other error.
export function planLimitScanDetail(error: string | null): string | null {
  if (error === null) return null;
  const match = SCAN_ERROR.exec(error.trim());
  if (!match) return null;
  const detail = (match[1] ?? "").trim();
  return detail.length > 0 ? detail : "Apify refused to start the scan's runs";
}

// Newest first: the unbroken run of terminal scans, from the latest one back,
// that Apify refused. null when the latest scan was not refused.
export function apifyBlockedStreak(
  scansNewestFirst: ReadonlyArray<{ startedAt: Date; error: string | null }>,
): { since: Date; scans: number } | null {
  let since: Date | null = null;
  let scans = 0;
  for (const scan of scansNewestFirst) {
    if (!isPlanLimitScanError(scan.error)) break;
    since = scan.startedAt;
    scans++;
  }
  return since ? { since, scans } : null;
}
