import { trpc } from "~/clients/trpc";
import { useRunEnd } from "./use-run-end";

const POLL_MS = 4000;
// Past this the server counts a run as dead too (see the cron lock).
const STALE_MS = 10 * 60_000;

function isRunning(lockedAt: Date | null | undefined): boolean {
  return !!lockedAt && Date.now() - lockedAt.getTime() < STALE_MS;
}

// Follows one scheduled job started from this page, a heartbeat included:
// whether it is running, and a call when a run ends. Starting a run refreshes
// getCronJobs, and it polls only until that run is over.
export function useJobRun(
  jobId: string | null | undefined,
  onEnd: () => void,
): boolean {
  const { data } = trpc.trustclaw.getCronJobs.useQuery(
    { jobId: jobId ?? undefined, limit: 1 },
    {
      enabled: !!jobId,
      refetchInterval: (query) =>
        isRunning(query.state.data?.items[0]?.lockedAt) ? POLL_MS : false,
    },
  );
  const job = jobId ? data?.items[0] : undefined;
  useRunEnd(job?.lastRunAt, onEnd);
  return isRunning(job?.lockedAt);
}
