import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { Prisma } from "~/generated/prisma/client";
import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { computeNextRunSafe } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";
import { isQstashEnabled, scheduleNextFire } from "~/server/clients/qstash";
import { syncDueUrlSources } from "~/server/api/routers/trustclaw/knowledge-service";
import { syncDueAssistantSources } from "~/server/knowledge/sources/sync-due";
import { backfillDueTurns } from "~/server/api/routers/trustclaw/turn-backfill";
import { copyForEverybody } from "~/server/memory";
import { purgeDeletedAgents } from "~/server/api/routers/trustclaw/purge-deleted-agents";
import { dispatchCronQueue, type QueuedCronJob } from "~/server/cron/dispatch";

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// The sweeper itself must outlive its staggered dispatch fan-out (up to 15s
// of jitter plus one fetch per job) - on the default ceiling it can be killed
// mid-dispatch, stranding claimed jobs until the stale-lock reclaim.
export const maxDuration = 300;

const LOCK_TIMEOUT_MS = 10 * 60 * 1000;

const claimedJobRow = z.object({
  id: z.string(),
  instanceId: z.string(),
  expression: z.string(),
  timezone: z.string(),
  // The nextRunAt the claim took (null for a stale-lock reclaim).
  scheduledFor: z.date().nullable().optional(),
});

const staleJobRow = z.object({
  id: z.string(),
  expression: z.string(),
  timezone: z.string(),
});

function parseNowOverride(request: Request): Date {
  if (env.NODE_ENV !== "development") return new Date();

  const url = new URL(request.url);
  const nowParam = url.searchParams.get("now");
  if (!nowParam) return new Date();

  const parsed = new Date(nowParam);
  if (isNaN(parsed.getTime())) return new Date();

  return parsed;
}

// Knowledge re-sync runs after dispatch, in the same 300s function. Each
// sync can take ~70s (25s fetch + 45s HydraDB write), so stop starting new
// ones well before the function's end, counted from its start.
const KNOWLEDGE_SYNC_START_BY_MS = 215_000;
const ASSISTANT_SYNC_HARD_DEADLINE_MS = 285_000;

export async function GET(request: Request) {
  const startedAt = Date.now();
  // Vercel auto-injects CRON_SECRET when crons are declared in vercel.json and
  // sends `Authorization: Bearer <CRON_SECRET>` on cron-triggered requests.
  // In dev we allow unauthenticated calls so the local trigger script works.
  if (env.NODE_ENV !== "development") {
    // Fail closed before the bearer comparison: if CRON_SECRET is missing
    // (e.g. env validation was bypassed and the var was never set), the
    // expected header would interpolate to `Bearer undefined` and accept
    // anyone sending that literal string. Reject the request outright.
    if (typeof env.CRON_SECRET !== "string" || env.CRON_SECRET.length === 0) {
      return new Response("Server misconfigured: CRON_SECRET missing", {
        status: 503,
      });
    }
    const auth = request.headers.get("authorization") ?? "";
    if (!safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const now = parseNowOverride(request);
  const invocationId = crypto.randomUUID();
  const lockTimeout = new Date(now.getTime() - LOCK_TIMEOUT_MS);

  const claimedJobs = z.array(claimedJobRow).parse(
    await db.$queryRaw`
      WITH due AS (
        SELECT cj.id, cj."nextRunAt" AS "scheduledFor"
        FROM composio_claw_cron_job cj
        JOIN composio_claw_instance ci ON cj."instanceId" = ci.id
        WHERE cj.enabled = true
          AND (
            (cj."nextRunAt" <= ${now} AND cj."lockedAt" IS NULL)
            OR (cj."lockedAt" IS NOT NULL AND cj."lockedAt" < ${lockTimeout})
          )
        FOR UPDATE OF cj SKIP LOCKED
      )
      UPDATE composio_claw_cron_job cj
      SET
        "lockedAt" = ${now},
        "lockedBy" = ${invocationId},
        "nextRunAt" = NULL
      FROM due
      WHERE cj.id = due.id
      RETURNING cj.id, cj."instanceId", cj.expression, cj.timezone,
        due."scheduledFor"
    `,
  );

  // Advance nextRunAt for past-due jobs that can't be claimed (disabled)
  const staleJobs = z.array(staleJobRow).parse(
    await db.$queryRaw`
      SELECT id, expression, timezone
      FROM composio_claw_cron_job
      WHERE "nextRunAt" <= ${now}
        AND "lockedAt" IS NULL
        AND enabled = false
    `,
  );

  if (staleJobs.length > 0) {
    const values = staleJobs
      .map((job) => {
        const nextRunAt = computeNextRunSafe(job.expression, job.timezone);
        return nextRunAt
          ? Prisma.sql`(${job.id}, ${nextRunAt}::timestamptz)`
          : null;
      })
      .filter((v): v is Prisma.Sql => v !== null);

    if (values.length > 0) {
      await db.$queryRaw`
        UPDATE composio_claw_cron_job AS cj
        SET "nextRunAt" = v."nextRunAt"::timestamptz
        FROM (VALUES ${Prisma.join(values)}) AS v(id, "nextRunAt")
        WHERE cj.id = v.id
      `;
    }
  }

  // Orphaned run rows: the function died mid-run (deploy, crash, timeout)
  // before finalize could flip the status, so the row spins as "running"
  // forever in run history. Each segment of a run ends inside the 300s
  // ceiling and re-stamps the job's lock on handoff, so a run still "running"
  // past the lock timeout whose job lock has gone stale too is dead - mark it
  // failed. A long segmented run keeps its lock fresh and is left alone.
  await db.cronRun.updateMany({
    where: {
      status: "running",
      startedAt: { lt: lockTimeout },
      job: {
        OR: [{ lockedAt: null }, { lockedAt: { lt: lockTimeout } }],
      },
    },
    data: {
      status: "failed",
      finishedAt: now,
      error: "Run interrupted (function terminated)",
    },
  });

  // One execute invocation per job (isolation: a poisoned job can't take
  // down batchmates), but one account's jobs run one after another: they
  // share a conversation and a model key, and a same-minute burst of them hit
  // the provider's rate limit together and all failed. Each run starts the
  // account's next job when it ends (dispatchCronQueue). Accounts are
  // staggered so a herd doesn't slam the providers in one burst.
  const queues = new Map<string, QueuedCronJob[]>();
  for (const job of [...claimedJobs].sort(
    (a, b) =>
      (a.scheduledFor?.getTime() ?? 0) - (b.scheduledFor?.getTime() ?? 0),
  )) {
    const queue = queues.get(job.instanceId) ?? [];
    queue.push({
      jobId: job.id,
      ...(job.scheduledFor
        ? { scheduledFor: job.scheduledFor.toISOString() }
        : {}),
    });
    queues.set(job.instanceId, queue);
  }
  const queueList = [...queues.values()];
  const started = await Promise.all(
    queueList.map(
      (queue, i) =>
        new Promise<boolean>((resolve) => {
          setTimeout(
            () => {
              dispatchCronQueue(queue, invocationId, now.toISOString()).then(
                resolve,
                () => resolve(false),
              );
            },
            Math.min(i * 400, 15_000),
          );
        }),
    ),
  );

  // dispatchCronQueue releases and re-arms any job it couldn't start (it is
  // addressed to this project's own deployment, see selfUrl).
  const dispatched = queueList.flatMap((queue, i) =>
    queue.map((entry) => ({
      jobId: entry.jobId,
      status: started[i] ? "dispatched" : "dispatch_failed",
    })),
  );

  // QStash chain-heal: jobs that are scheduled for the future but have no
  // pending one-shot (a delivery was lost, or QStash was enabled after the
  // job existed) get their next fire re-armed. Runs after dispatch so it
  // never delays due jobs. The claim query above already covers PAST-due
  // jobs, so together the sweeper fully self-heals the push path. Bounded
  // per tick; anything beyond heals on the next tick.
  if (isQstashEnabled()) {
    const orphans = await db.cronJob.findMany({
      where: {
        enabled: true,
        lockedAt: null,
        qstashMessageId: null,
        nextRunAt: { gt: now },
      },
      select: { id: true, nextRunAt: true },
      take: 100,
    });
    for (const orphan of orphans) {
      await scheduleNextFire(orphan.id, orphan.nextRunAt);
    }
  }

  // Re-fetch of "keep in sync" knowledge links that are due. After the response, so
  // slow or dead pages can never delay job dispatch; syncDueUrlSources records
  // per-source failures itself and never throws.
  after(() => syncDueUrlSources(now, startedAt + KNOWLEDGE_SYNC_START_BY_MS));

  // Reconciliation of due Assistant sources (opt-in connected-app
  // monitoring). Each source is time-boxed and resumes from its checkpoint;
  // the sweep stops starting new ones at the same point as the link re-sync
  // and nothing may run past the function's own ceiling.
  after(() =>
    syncDueAssistantSources(
      now,
      startedAt + KNOWLEDGE_SYNC_START_BY_MS,
      startedAt + ASSISTANT_SYNC_HARD_DEADLINE_MS,
    ),
  );

  // Deleted agents past their 30-day restore window go for good, with their
  // jobs and pending QStash fires. Never throws.
  after(() => purgeDeletedAgents(now));

  // Chat history from before live turn recording, copied into HydraDB once
  // per instance; a pass that runs out of time continues through QStash.
  after(() =>
    backfillDueTurns(
      startedAt + KNOWLEDGE_SYNC_START_BY_MS,
      startedAt + ASSISTANT_SYNC_HARD_DEADLINE_MS,
    ),
  );

  // Memory of people with a HydraDB of their own: what the copy after each
  // save left undone. Never throws.
  after(() => copyForEverybody(startedAt + KNOWLEDGE_SYNC_START_BY_MS));

  return NextResponse.json({
    dispatched: claimedJobs.length,
    results: dispatched,
    now: now.toISOString(),
  });
}
