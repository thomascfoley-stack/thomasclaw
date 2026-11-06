import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";

// QStash as a precise, durable one-shot timer for cron jobs.
//
// Instead of translating user-timezone cron expressions into QStash's cron
// syntax (DST-lossy), the app keeps computing `nextRunAt` with the existing
// timezone-aware croner logic and publishes ONE delayed QStash message per
// upcoming fire, targeting /api/cron/qstash. After each run the next fire is
// scheduled. QStash brings exact-minute delivery, retries with backoff, and a
// DLQ; the daily Vercel sweeper stays on as the self-healing backstop (it
// picks up any job whose chain broke), and atomic lock claims make the two
// paths race-safe.
//
// Everything here is env-gated: without QSTASH_TOKEN the functions no-op and
// the sweeper remains the only scheduler (today's behavior).

// QStash takes a URL destination raw in the path (its docs: /v2/publish/https://example.com);
// percent-encoding it makes the regional endpoints answer 400 "invalid scheme".
const QSTASH_BASE = `${(env.QSTASH_URL ?? "https://qstash.upstash.io").replace(/\/+$/, "")}/v2`;

// QStash rejects a deduplication id with ':' in it ("DeduplicationId cannot
// contain ':'"), so ids are reduced to letters, digits, '-' and '_'.
function dedupId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "-");
}

export function isQstashEnabled(): boolean {
  return !!env.QSTASH_TOKEN && !!env.NEXT_PUBLIC_APP_URL;
}

function deliveryUrl(): string {
  return `${env.NEXT_PUBLIC_APP_URL}/api/cron/qstash`;
}

/**
 * Publish the job's next fire as a delayed one-shot message and remember the
 * message id (so disable/delete can cancel it). Cancels any previously
 * scheduled fire first, so edits and manual runs can't double-schedule.
 * Best-effort: a QStash hiccup leaves the job to the sweeper backstop.
 */
export async function scheduleNextFire(
  jobId: string,
  nextRunAt: Date | null,
): Promise<void> {
  if (!isQstashEnabled()) return;

  try {
    await cancelScheduledFire(jobId);
    if (!nextRunAt) return;

    // Only schedule fires for jobs that still exist and are enabled.
    const job = await db.cronJob.findUnique({
      where: { id: jobId },
      select: { enabled: true },
    });
    if (!job?.enabled) return;

    const res = await fetch(`${QSTASH_BASE}/publish/${deliveryUrl()}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.QSTASH_TOKEN}`,
        "Content-Type": "application/json",
        // Absolute delivery time (unix seconds). QStash fires at this
        // moment; retries with backoff on non-2xx.
        "Upstash-Not-Before": String(Math.floor(nextRunAt.getTime() / 1000)),
        "Upstash-Retries": "3",
        // No deduplication id: the previous fire was just cancelled, and
        // QStash drops a publish whose id matches that cancelled message, so
        // a per-minute id lost the next fire after every manual run. A
        // duplicate delivery is harmless: the qstash route's claim is atomic.
      },
      body: JSON.stringify({ jobId }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(
        `[qstash] schedule failed for job ${jobId}: ${res.status} ${await res
          .text()
          .catch(() => "")}`,
      );
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      messageId?: string;
    } | null;
    if (data?.messageId) {
      await db.cronJob
        .update({
          where: { id: jobId },
          data: { qstashMessageId: data.messageId },
        })
        .catch(() => undefined); // job deleted in the meantime - fine
    }
  } catch (error) {
    // Never let scheduling problems break the run that triggered them - the
    // sweeper will still fire the job, just less punctually.
    console.error(`[qstash] scheduleNextFire failed for job ${jobId}:`, error);
  }
}

/**
 * Cancel the job's pending one-shot (disable, delete, or reschedule). Safe to
 * call when nothing is scheduled.
 */
export async function cancelScheduledFire(jobId: string): Promise<void> {
  if (!isQstashEnabled()) return;

  const job = await db.cronJob
    .findUnique({ where: { id: jobId }, select: { qstashMessageId: true } })
    .catch(() => null);
  const messageId = job?.qstashMessageId;
  if (!messageId) return;

  try {
    // 404 = already delivered or expired - equally "not pending anymore".
    await fetch(`${QSTASH_BASE}/messages/${messageId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${env.QSTASH_TOKEN}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error(`[qstash] cancel failed for job ${jobId}:`, error);
  }
  await db.cronJob
    .update({ where: { id: jobId }, data: { qstashMessageId: null } })
    .catch(() => undefined);
}

/**
 * Verify an inbound QStash delivery signature (JWT in Upstash-Signature).
 * Checks against both current and next signing keys to survive rotation.
 */
export async function verifyQstashSignature(
  signature: string,
  body: string,
  url: string,
): Promise<boolean> {
  const keys = [
    env.QSTASH_CURRENT_SIGNING_KEY,
    env.QSTASH_NEXT_SIGNING_KEY,
  ].filter((k): k is string => !!k);
  if (keys.length === 0 || !signature) return false;

  const { Receiver } = await import("@upstash/qstash");
  for (const key of keys) {
    try {
      const receiver = new Receiver({
        currentSigningKey: key,
        nextSigningKey: key,
      });
      const ok = await receiver.verify({ signature, body, url });
      if (ok) return true;
    } catch {
      // try the next key
    }
  }
  return false;
}

/**
 * Queue a CRON_SECRET-authenticated POST back into this app through QStash.
 * Segment handoffs used to fetch the deployment directly, so a long run was
 * one chain of self-invocations and Vercel cut it off with 508
 * INFINITE_LOOP_DETECTED after a few segments. A QStash delivery reaches the
 * route as a fresh external request, so the chain restarts every segment.
 * Returns true once QStash accepted the message; false (QStash off, or the
 * publish failed) tells the caller to fall back to the direct call.
 */
export async function publishSelfPost(a: {
  path: string;
  body: unknown;
  deduplicationId: string;
  // Deliver no earlier than this (e.g. after a provider's rate limit).
  notBefore?: Date;
}): Promise<boolean> {
  if (!isQstashEnabled() || !env.CRON_SECRET) return false;
  const published = await publishQstashMessage({
    destination: selfUrl(a.path),
    body: JSON.stringify(a.body),
    deduplicationId: a.deduplicationId,
    ...(a.notBefore ? { notBefore: a.notBefore } : {}),
    retries: 2,
    forwardHeaders: { Authorization: `Bearer ${env.CRON_SECRET}` },
  });
  return published !== null;
}

// ---- Competitor Radar additions (docs/competitor-radar.md) ----------------
// Used only when QStash is configured; Radar works fully without them.

const scheduleCreated = z.object({ scheduleId: z.string() }).passthrough();
const scheduleRow = z
  .object({
    scheduleId: z.string(),
    destination: z.string(),
    cron: z.string(),
    isPaused: z.boolean().nullish(),
  })
  .passthrough();
const publishResult = z.object({ messageId: z.string() }).passthrough();

/**
 * Create or update a QStash schedule. Upstash-Schedule-Id makes the call an
 * upsert, so repeated calls with the same id converge. Throws on failure.
 */
export async function upsertQstashSchedule(a: {
  scheduleId: string;
  destination: string;
  cron: string;
  body?: string;
  retries?: number;
}): Promise<{ scheduleId: string }> {
  if (!env.QSTASH_TOKEN) throw new Error("[qstash] QSTASH_TOKEN is not set");
  const res = await fetch(`${QSTASH_BASE}/schedules/${a.destination}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.QSTASH_TOKEN}`,
      "Content-Type": "application/json",
      "Upstash-Cron": a.cron,
      "Upstash-Schedule-Id": a.scheduleId,
      "Upstash-Retries": String(a.retries ?? 3),
    },
    body: a.body ?? "{}",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(
      `[qstash] schedule upsert failed for ${a.scheduleId}: ${res.status}`,
    );
  }
  const parsed = scheduleCreated.safeParse(await res.json().catch(() => null));
  return { scheduleId: parsed.success ? parsed.data.scheduleId : a.scheduleId };
}

/** Read a QStash schedule; null when it does not exist. */
export async function getQstashSchedule(scheduleId: string): Promise<{
  scheduleId: string;
  destination: string;
  cron: string;
  isPaused: boolean;
} | null> {
  if (!env.QSTASH_TOKEN) throw new Error("[qstash] QSTASH_TOKEN is not set");
  const res = await fetch(
    `${QSTASH_BASE}/schedules/${encodeURIComponent(scheduleId)}`,
    {
      headers: { Authorization: `Bearer ${env.QSTASH_TOKEN}` },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(
      `[qstash] schedule read failed for ${scheduleId}: ${res.status}`,
    );
  }
  const parsed = scheduleRow.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new Error(`[qstash] unexpected schedule response for ${scheduleId}`);
  }
  return {
    scheduleId: parsed.data.scheduleId,
    destination: parsed.data.destination,
    cron: parsed.data.cron,
    isPaused: parsed.data.isPaused ?? false,
  };
}

/**
 * Publish one (optionally delayed) message. Best-effort: returns null (and
 * logs) on failure or when QStash is not enabled.
 */
export async function publishQstashMessage(a: {
  destination: string;
  body: string;
  notBefore?: Date;
  deduplicationId?: string;
  retries?: number;
  // Headers QStash sets on the delivery itself (sent as Upstash-Forward-*).
  forwardHeaders?: Record<string, string>;
}): Promise<{ messageId: string } | null> {
  if (!isQstashEnabled()) return null;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.QSTASH_TOKEN}`,
    "Content-Type": "application/json",
    "Upstash-Retries": String(a.retries ?? 3),
  };
  for (const [name, value] of Object.entries(a.forwardHeaders ?? {})) {
    headers[`Upstash-Forward-${name}`] = value;
  }
  if (a.notBefore) {
    headers["Upstash-Not-Before"] = String(
      Math.floor(a.notBefore.getTime() / 1000),
    );
  }
  if (a.deduplicationId) {
    headers["Upstash-Deduplication-Id"] = dedupId(a.deduplicationId);
  }
  try {
    const res = await fetch(`${QSTASH_BASE}/publish/${a.destination}`, {
      method: "POST",
      headers,
      body: a.body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[qstash] publish failed: ${res.status}`);
      return null;
    }
    const parsed = publishResult.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      console.error("[qstash] publish returned an unexpected response");
      return null;
    }
    return { messageId: parsed.data.messageId };
  } catch (error) {
    console.error(
      `[qstash] publish failed: ${error instanceof Error ? error.name : "error"}`,
    );
    return null;
  }
}
