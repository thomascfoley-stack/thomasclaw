# Claw Cron System

## Overview

One scheduled job = one agent run = one `CronRun` history row (a long run spans several **segments**, see below). Two schedulers coexist race-safely over the same DB locks:

1. **Sweeper (always on):** Vercel Cron hits `GET /api/cron/trustclaw` (configured in `vercel.json`). It claims due jobs atomically and dispatches one `POST /api/cron/trustclaw/execute` invocation **per account**, whose jobs **run one after another** (`~/server/cron/dispatch.ts`): the sweep starts each account's first job with the rest as `queue`, and every run starts the next queued job when its chain ends (success, failure or lost lock): in the same invocation while that is under 30s old, else in an `/execute` of its own (the smoke breaks, the standup and the weekly review always get their own, they plan around a whole segment). Vercel answers 508 once a chain of self-calls is about five long, so every call carries how many came before it (`calls`) and only the first four start queued jobs, which leaves a long job calls for its next segments. What is left of the queue then (or after a 508) is unlocked, stays due at its own time, and the next sweep starts it on a new chain. A same-minute burst of one account's jobs shared one conversation and one model key and all hit the provider's rate limit. The sweep runs every 30 minutes, so without QStash a job starts up to 30 minutes after its time; `vercel.json` needs Vercel Pro for that (Hobby refuses anything more often than daily). Every self-call (this dispatch, Run now, segment continues) is addressed with `selfUrl` (`~/server/clients/self-url.ts`): `NEXT_PUBLIC_APP_URL`, never `VERCEL_PROJECT_PRODUCTION_URL`, which is the project's shortest custom domain even when that domain only forwards here, and a forward drops the bearer token.
2. **QStash push (env-gated):** when `QSTASH_TOKEN` is set, each run schedules the job's next fire as a delayed one-shot QStash message targeting `POST /api/cron/qstash`. Exact-minute delivery between sweeps. Without the env vars everything no-ops and the sweeper is the only scheduler.

## Architecture

```
Vercel Cron sweeper                    QStash one-shot (env-gated)
    |                                       |
    v                                       v
GET /api/cron/trustclaw               POST /api/cron/qstash
    |                                       |
    |  1. Atomic UPDATE..RETURNING          |  1. Verify Upstash signature
    |     claims due + stale-locked jobs    |  2. Atomic claim (same lock
    |  2. Advances nextRunAt for disabled   |     the sweeper uses; loser
    |     past-due jobs                     |     acks 200 and skips)
    |  3. Re-arms QStash orphans            |  3. after(runSingleCronJob)
    |     (chain-heal backstop)             |
    |  4. One fetch per account,            |
    |     jittered (i*400ms, cap 15s)       |
    v                                       |
POST /execute (one or more jobs)            |
    |  1. Validates fencing token           |
    |     (lockedBy === invocationId)       |
    |  2. Routes to worker queue if         |
    |     WORKER_QUEUE_ENABLED, else        |
    |     after(runSingleCronJob)           |
    |  3. ACKs 202 immediately              |
    v                                       v
        runSingleCronJob()  (src/server/cron/run-single-job.ts)
    |  1. Creates CronRun row (status "running")
    |  2. Runs one segment (200s soft / 255s hard budget, run-segments.ts)
    |  3. Cut mid-task? Banks the segment's tokens on the run row and POSTs
    |     /api/cron/trustclaw/continue -> next segment (back to 2), run row
    |     stays "running". The worker loops in-process instead.
    |  4. Last segment - finalizeSuccess: run row -> succeeded (+result
    |     snippet, tokens), fenced lock release, nextRunAt recomputed,
    |     QStash next fire armed; then Telegram delivery (if linked)
    |  5. finalizeFailure: run row -> failed. An agent's job (conversationId
    |     set, not a manual run) first retries twice, 5 min apart
    |     (retryAttempt, retry.ts); after that consecutiveFailures++,
    |     AUTO-PAUSE at 3 straight failures (enabled=false + Telegram notice),
    |     and the agent gets a "Needs you" flag
```

### Segmented runs

Vercel Hobby hard-kills every function at 300s (after() work included) and a kill skips finalize, so a run longer than that is cut into segments, like the web chat's (`agent/run-segments.ts`, `agent/generate-segment.ts`):

- Each segment stops starting steps at 200s and aborts a step still running at 255s, keeping the steps that finished. It then POSTs `POST /api/cron/trustclaw/continue` (CRON_SECRET bearer, dev included; addressed via `selfUrl`, i.e. `VERCEL_PROJECT_PRODUCTION_URL` on Vercel, since `NEXT_PUBLIC_APP_URL` can name another host) with `{ jobId, invocationId, runId, conversationId, lockedAt, now, segment }`.
- The continue route accepts only a still-"running" run and takes the lock over with `handOffCronLock`: an `UPDATE ... WHERE lockedBy = invocationId AND lockedAt = <the previous segment's stamp>` that re-stamps `lockedAt`. That stamp is the segment's claim (a duplicate handoff loses the race) and the heartbeat that keeps a long chain clear of the 10-minute stale reclaim. It then runs the next segment in after() (`continueCronJob`) from the persisted transcript (Scheduled tasks), with the hidden `CONTINUE_PROMPT` plus the job's prompt (scheduled runs share one conversation and can interleave) and `recallQuery` = the job's prompt.
- Handoff outcomes: 202 = handed off; 409 = the lock was lost (paused, deleted, reclaimed) - the run row is closed as failed and the job left alone; anything else (or a timeout) re-reads the job, and a re-stamped lock means the request landed.
- A chain that ends unfinished - `MAX_RUN_SEGMENTS` (30) reached, a single step past the budget, or a failed handoff - is a failed run (`CRON_SEGMENT_ERRORS`), so it counts toward auto-pause: a job too big to ever finish stops running nightly.
- Tokens accumulate on the run row across segments (`increment`).

Manual runs: `runCronJobNow` (tRPC) claims the same lock with a fresh invocationId and POSTs to `/execute` with `trigger: "manual"`. Paused jobs stay runnable manually, so a fix can be verified before re-enabling.

## Locking & Concurrency

Jobs use DB-level locking via atomic `UPDATE ... WHERE` to prevent duplicates:

- **Claim**: Sets `lockedAt`, `lockedBy` (UUID), clears `nextRunAt`
- **Release**: On success/error, clears lock and recomputes `nextRunAt`
- **Fencing**: Release queries include `WHERE lockedBy = invocationId` so a stale-reclaimed lock can't be overwritten by the original holder
- **Heartbeat**: each segment handoff re-stamps `lockedAt` (fenced on `invocationId` + the previous stamp), so a multi-segment run's lock stays fresh
- **Stale recovery**: Jobs locked for >10 minutes are reclaimed (covers crashed functions). The sweeper marks a `running` run row failed only once both its start and its job's lock are older than that, so a live long chain is left alone

| Scenario | How it's handled |
|---|---|
| Sweeper and QStash both fire | Atomic claim - only one wins, the other acks and skips |
| Two concurrent sweeper invocations | Atomic UPDATE - only one wins per row |
| Job takes a while, next tick fires | `nextRunAt=NULL` on claim prevents re-pick |
| Function crashes mid-run | Stale lock reclaimed after 10 minutes |
| Run needs more than one 300s function | Segmented: checkpoint at 200s/255s, continue in `/continue`, finalize on the last segment |
| Run never finishes | Failed after 30 segments (or a stalled step); counts toward auto-pause |
| Job paused/deleted mid-chain | Next handoff's lock CAS fails (409); run row closed as failed, job untouched |
| Job fails 3x in a row | Auto-paused (enabled=false), user notified via Telegram |
| An agent's job fails | Retried twice 5 minutes apart (`retryAttempt`, run trigger "retry"), then counted once; a standing failure or an auto-pause flags the agent |
| Agent deleted | Its heartbeat (and, by choice, its tasks) paused; purged with its jobs by this sweep 30 days later (`purgeDeletedAgents`) |
| Missed tick / lost QStash delivery | Sweeper claims past-due jobs; chain-heal re-arms future ones |
| Job disabled while running | Toggle clears lock; running agent's fenced release is a no-op |
| Job deleted while running | Row gone; release updates 0 rows; CronRun rows cascade away |
| Poisoned job | Its own run row, lock and failure count; its end (even a failure) starts the account's next queued job |
| Several jobs of one account due together | Queued: they run one at a time, each re-stamps its lock when it starts |
| A run fails or ends unfinished | The CronRun row and the Scheduled tasks reply row both say why (an empty reply row is hidden in the chat) |

## Key Files

| File | Purpose |
|---|---|
| `route.ts` | Sweeper - claims due jobs, per-job dispatch, QStash chain-heal |
| `execute/route.ts` | Per-job executor - fencing check, worker-queue routing, `after()` |
| `execute/route.schema.ts` | Zod schemas for execute body + worker payload |
| `continue/route.ts` | Next segment of a long run - bearer check, open-run check, lock handoff, `after()` |
| `continue/route.schema.ts` | Zod schema for the continue body |
| `../qstash/route.ts` | QStash delivery endpoint - signature verify, atomic claim |
| `~/server/cron/run-single-job.ts` | The runner: CronRun rows, segments + handoff, finalize, auto-pause |
| `~/server/clients/qstash.ts` | `scheduleNextFire` / `cancelScheduledFire` / signature verify |
| `~/server/api/routers/trustclaw/runCronJobNow.ts` | Manual "Run now" (tRPC) |
| `~/server/api/routers/trustclaw/getCronRuns.ts` | Run history for the settings UI |
| `~/server/api/routers/trustclaw/toggleCronJob.ts` | Toggle; resets failure streak on enable; syncs QStash |
| `~/server/api/routers/trustclaw/deleteCronJob.ts` | Delete; cancels pending QStash fire first |
| `~/server/api/routers/trustclaw/agent/tools/cron-utils.ts` | `computeNextRunAt()`, `validateCronExpression()` |

## Database Schema

```
CronJob: id, instanceId, expression, prompt, timezone, enabled,
         lastRunAt, nextRunAt, lockedAt, lockedBy, lastError,
         consecutiveFailures, retryAttempt, qstashMessageId
CronRun: id, jobId, instanceId, status (running|succeeded|failed),
         trigger (schedule|manual|retry), startedAt, finishedAt, error,
         resultText (first 500 chars), inputTokens, outputTokens
```

## Env

| Var | Effect |
|---|---|
| `CRON_SECRET` | Bearer auth for sweeper + execute (Vercel injects it on cron ticks) and the segment `continue` route (always required there) |
| `QSTASH_TOKEN` | Enables push scheduling (publish/cancel one-shots) |
| `QSTASH_CURRENT_SIGNING_KEY` / `QSTASH_NEXT_SIGNING_KEY` | Verify inbound QStash deliveries |
| `WORKER_QUEUE_ENABLED` + `REDIS_URL` | Route runs to the standalone BullMQ worker instead of `after()` |

## Local Testing

Requires `psql` for DB commands and the dev server running (`pnpm dev`).

```bash
# List all jobs and their status (RUNNING/DUE/SCHEDULED/ERRORED/IDLE)
./scripts/test-cron.sh list

# Make a job due by setting nextRunAt to the past
./scripts/test-cron.sh make-due <job-id>
./scripts/test-cron.sh make-due <job-id> "5 minutes ago"

# Trigger the cron (with dev server running)
./scripts/test-cron.sh trigger

# Trigger with a fake time (dev only - ignored in production)
./scripts/test-cron.sh trigger --now "2025-06-15T09:00:00Z"

# Check a job's full status (lock state, error, timestamps)
./scripts/test-cron.sh status <job-id>

# Force-unlock a stuck job
./scripts/test-cron.sh unlock <job-id>
```

The Settings > Scheduled Tasks card also exposes Run now and per-job run history, which is usually the fastest way to test a job end to end.

**Date override (`--now`):** The cron route accepts a `?now=` query param in development mode. This overrides `new Date()` for the claim query and flows through to the execute endpoint for `lastRunAt`. Useful for testing time-specific schedules without waiting or manipulating the DB.
