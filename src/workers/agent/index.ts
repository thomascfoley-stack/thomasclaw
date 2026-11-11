/* eslint-disable no-console -- worker process entrypoint; logs to stdout/stderr for the container log stream */
//
// Standalone agent worker (Phase 2). Runs OUTSIDE Vercel - in a long-lived
// container with no function-duration ceiling - consuming the agent-jobs queue
// and driving each run to completion via the portable runAgent(). All
// persistence (assistant row, memory flush, compaction, cleanup) happens inside
// the agent's onFinish, so the worker only needs to invoke runAgent.
//
// Run locally:  SKIP_ENV_VALIDATION=1 REDIS_URL=... pnpm exec tsx src/workers/agent/index.ts
//
import { env } from "~/env";
import { createAgentWorker } from "~/server/clients/job-queue";
import { runAgent } from "~/server/workers/agent-runner";
import { runSingleCronJob } from "~/server/cron/run-single-job";
import { syncDueAssistantSources } from "~/server/assistant/sources/sync-due";
import { syncDueUrlSources } from "~/server/api/routers/trustclaw/knowledge-service";
import { purgeDeletedAgents } from "~/server/api/routers/trustclaw/purge-deleted-agents";
import { isSdrEnabled } from "~/server/sdr/access";
import { sweepSdr } from "~/server/sdr/schedule";

const worker = createAgentWorker(async (job) => {
  const data = job.data;
  if (data.kind === "cron") {
    console.log(`[worker] cron job ${job.id} starting (job=${data.jobId})`);
    await runSingleCronJob({
      jobId: data.jobId,
      invocationId: data.invocationId,
      trigger: data.trigger ?? "schedule",
      nowOverride: data.nowOverride,
      scheduledFor: data.scheduledFor,
      queue: data.queue ?? [],
      continueInline: true,
    });
    return;
  }
  console.log(`[worker] job ${job.id} starting (instance=${data.instanceId})`);
  await runAgent({
    instanceId: data.instanceId,
    userMessage: data.userMessage,
    source: data.source,
    conversationId: data.conversationId,
  });
});

worker.on("completed", (job) => {
  console.log(`[worker] job ${job.id} completed`);
});
worker.on("failed", (job, err) => {
  console.error(`[worker] job ${job?.id ?? "?"} failed:`, err);
});
worker.on("error", (err) => {
  console.error("[worker] worker error:", err);
});

console.log("[worker] agent worker started - waiting for jobs");

// Hourly knowledge sweep (docs/knowledge-sync-plan.md 2.2). Vercel Hobby
// crons fire once a day, so source kinds with an hourly cadence only get it
// from here. Same bounded sweep the daily cron runs; a pass that overruns is
// cut by its own deadlines, and the next tick waits for it to finish.
const SWEEP_MS = (env.SOURCES_SWEEP_MINUTES ?? 60) * 60_000;
const SWEEP_BUDGET_MS = 20 * 60_000;
let sweeping = false;
async function sweepKnowledge() {
  if (sweeping) return;
  sweeping = true;
  const started = Date.now();
  const now = new Date();
  try {
    const sources = await syncDueAssistantSources(
      now,
      started + SWEEP_BUDGET_MS,
      started + SWEEP_BUDGET_MS + 90_000,
    );
    await syncDueUrlSources(now, started + SWEEP_BUDGET_MS);
    console.log(
      `[worker] knowledge sweep: ${sources.synced} source(s) synced, ${sources.purged} record(s) purged in ${Date.now() - started}ms`,
    );
  } catch (err) {
    console.error("[worker] knowledge sweep failed:", err);
  } finally {
    sweeping = false;
  }
}
const sweepTimer =
  SWEEP_MS > 0 ? setInterval(() => void sweepKnowledge(), SWEEP_MS) : null;
if (sweepTimer) {
  console.log(`[worker] knowledge sweep every ${SWEEP_MS / 60_000} min`);
}

// The SDR's scheduler when self-hosted (docs/sdr.md): without QStash, this
// sweep every 5 minutes runs each unpaused lane's missed slot once (the run
// row's slot key keeps it to once) and is a no-op while SDR_ENABLED is off.
const SDR_SWEEP_MS = 5 * 60_000;
let sdrSweeping = false;
async function sweepSdrLanes() {
  if (sdrSweeping || !isSdrEnabled()) return;
  sdrSweeping = true;
  try {
    const res = await sweepSdr(new Date());
    if (res.dispatched.length > 0) {
      console.log(`[worker] sdr sweep dispatched ${res.dispatched.join(", ")}`);
    }
  } catch (err) {
    console.error("[worker] sdr sweep failed:", err);
  } finally {
    sdrSweeping = false;
  }
}
const sdrTimer = setInterval(() => void sweepSdrLanes(), SDR_SWEEP_MS);

// Deleted agents past their 30-day restore window, purged hourly here (the
// daily cron sweep does the same on Vercel). purgeDeletedAgents never throws.
const PURGE_MS = 60 * 60_000;
async function purgeAgents() {
  const res = await purgeDeletedAgents(new Date());
  if (res.purged > 0) {
    console.log(`[worker] purged ${res.purged} deleted agent(s)`);
  }
}
const purgeTimer = setInterval(() => void purgeAgents(), PURGE_MS);

// Graceful shutdown: stop accepting new jobs and let in-flight ones finish
// (within the platform's grace period) before the process exits, so a deploy
// or scale-down can't sever a run mid-tool-call.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[worker] ${signal} received - draining…`);
  if (sweepTimer) clearInterval(sweepTimer);
  clearInterval(sdrTimer);
  clearInterval(purgeTimer);
  try {
    await worker.close();
  } catch (err) {
    console.error("[worker] error during shutdown:", err);
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
