import Redis from "ioredis";
import { env } from "~/env";

// ─── Redis Client ────────────────────────────────────────────────────────────

const globalForRedis = globalThis as typeof globalThis & {
  redis: Redis | undefined;
  redisSubscriber: Redis | undefined;
  redisPublisher: Redis | undefined;
};

export function isRedisConfigured(): boolean {
  return !!env.REDIS_URL;
}

function createRedis(): Redis {
  if (!env.REDIS_URL) {
    throw new Error("Redis not configured");
  }
  const r = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
  // ioredis crashes the process on unhandled error events. Surface them in
  // logs instead so connection issues are still visible.
  r.on("error", (err) => {
    console.error("[redis] connection error:", err);
  });
  return r;
}

export function getRedis(): Redis | null {
  if (!env.REDIS_URL) return null;
  globalForRedis.redis ??= createRedis();
  return globalForRedis.redis;
}

/** Dedicated subscriber connection for pub/sub (enters subscriber mode). */
export function getRedisSubscriber(): Redis | null {
  if (!env.REDIS_URL) return null;
  globalForRedis.redisSubscriber ??= createRedis();
  return globalForRedis.redisSubscriber;
}

/** Dedicated publisher connection for pub/sub. */
export function getRedisPublisher(): Redis | null {
  if (!env.REDIS_URL) return null;
  globalForRedis.redisPublisher ??= createRedis();
  return globalForRedis.redisPublisher;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const STREAMING_KEY_TTL = 600; // 10 minutes

// ─── Streaming Message Tracker ──────────────────────────────────────────────
//
// Keyed by (instance, conversation): an instance can have several concurrent
// runs (web x3, telegram, cron), and a single instance-wide pointer let any
// run clobber another's resume pointer - killing cross-window reattach and
// leaking one conversation's stream into another's view.

// Delete only when the stored value is the caller's streamId - a plain DEL
// could race a newer run's SET and destroy its pointer.
const COMPARE_AND_DELETE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

function streamingKey(instanceId: string, conversationId: string): string {
  return `streaming:${instanceId}:${conversationId}`;
}

export async function setStreamingMessage(
  instanceId: string,
  conversationId: string,
  streamId: string,
): Promise<void> {
  const r = getRedis();
  if (!r) return;
  await r.set(
    streamingKey(instanceId, conversationId),
    streamId,
    "EX",
    STREAMING_KEY_TTL,
  );
}

export async function getStreamingMessage(
  instanceId: string,
  conversationId: string,
): Promise<string | null> {
  const r = getRedis();
  if (!r) return null;
  return r.get(streamingKey(instanceId, conversationId));
}

export async function clearStreamingMessage(
  instanceId: string,
  conversationId: string,
  expectedStreamId?: string,
): Promise<void> {
  const r = getRedis();
  if (!r) return;
  if (expectedStreamId) {
    await r.eval(
      COMPARE_AND_DELETE_LUA,
      1,
      streamingKey(instanceId, conversationId),
      expectedStreamId,
    );
    return;
  }
  await r.del(streamingKey(instanceId, conversationId));
}

// ─── Cross-Instance Run Abort ───────────────────────────────────────────────
//
// /api/chat/stop and /api/chat are separate routes, so on serverless they land
// on different instances and the in-process AbortController map can't reach
// the run. The stop route sets this flag; the run's driver polls it and aborts
// its local controller. The flag's value is the stopped run's claim time
// (Conversation.activeRunStartedAt), so a flag that outlives its run - a stop
// clicked just as the run finished - can never abort the conversation's NEXT
// run, which has a different claim.

const ABORT_FLAG_TTL = 300; // seconds - matches /api/chat maxDuration

function abortKey(conversationId: string): string {
  return `abort:${conversationId}`;
}

export async function requestRunAbort(
  conversationId: string,
  claimedAt: Date,
): Promise<void> {
  const r = getRedis();
  if (!r) return;
  await r.set(
    abortKey(conversationId),
    claimedAt.toISOString(),
    "EX",
    ABORT_FLAG_TTL,
  );
}

// A segmented run (run-segments.ts) watches its own claim AND the previous
// segment's: a stop that read the old claim just before the handoff must
// still land on the segment that took over.
export async function isRunAbortRequested(
  conversationId: string,
  claimedAt: Date | readonly Date[],
): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  const claims = (claimedAt instanceof Date ? [claimedAt] : claimedAt).map(
    (c) => c.toISOString(),
  );
  try {
    const flagged = await r.get(abortKey(conversationId));
    return flagged !== null && claims.includes(flagged);
  } catch {
    return false;
  }
}

export async function clearRunAbortRequest(
  conversationId: string,
): Promise<void> {
  const r = getRedis();
  if (!r) return;
  await r.del(abortKey(conversationId)).catch(() => undefined);
}

// ─── Telegram Deduplication ─────────────────────────────────────────────────

const TELEGRAM_DEDUP_TTL = 300; // 5 minutes

// Redis-less deployments lose Telegram dedup (retries become duplicate runs)
// and supersede-abort - degrade loudly, once per process, so operators learn
// it from the logs instead of from lost/duplicated messages.
let warnedTelegramNoRedis = false;
function warnTelegramNoRedis(): void {
  if (warnedTelegramNoRedis) return;
  warnedTelegramNoRedis = true;
  console.warn(
    "[redis] Redis not configured: Telegram dedup and abort disabled - retried updates may run twice and superseded runs won't stop.",
  );
}

/**
 * Attempt to claim a Telegram update for processing.
 * Returns true if this is the first time we've seen this update_id
 * (i.e. we should process it). Returns false if it's a duplicate/retry.
 */
export async function claimTelegramUpdate(
  updateId: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) {
    warnTelegramNoRedis();
    return true; // no dedup available - always claim
  }
  const result = await r.set(
    `telegram-update:${updateId}`,
    "1",
    "EX",
    TELEGRAM_DEDUP_TTL,
    "NX",
  );
  return result === "OK";
}

// ─── Telegram Active Generation Tracking ──────────────────────────────────

const TELEGRAM_ACTIVE_TTL = 600; // 10 minutes

/**
 * Mark a Telegram update as the active generation for an instance.
 * A newer update arriving will overwrite this, signaling the old one to abort.
 */
export async function setTelegramActive(
  instanceId: string,
  updateId: number,
): Promise<void> {
  const r = getRedis();
  if (!r) {
    warnTelegramNoRedis();
    return;
  }
  await r.set(
    `telegram-active:${instanceId}`,
    String(updateId),
    "EX",
    TELEGRAM_ACTIVE_TTL,
  );
}

/**
 * Get the currently active Telegram update ID for an instance.
 * Returns null if no active generation.
 */
export async function getTelegramActive(
  instanceId: string,
): Promise<number | null> {
  const r = getRedis();
  if (!r) {
    warnTelegramNoRedis();
    return null;
  }
  const val = await r.get(`telegram-active:${instanceId}`);
  return val ? Number(val) : null;
}

// ─── Telegram Run Continuations ─────────────────────────────────────────────

const TELEGRAM_CONTINUE_TTL = 600; // 10 minutes

function telegramContinueKey(updateId: number, segment: number): string {
  return `telegram-continue:${updateId}:${segment}`;
}

/**
 * Claim one segment of a long Telegram run (see run-segments.ts). True for
 * the first caller only, so a handoff that is retried - or timed out after it
 * landed - can't start the same segment twice.
 */
export async function claimTelegramContinuation(
  updateId: number,
  segment: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) {
    warnTelegramNoRedis();
    return true;
  }
  const result = await r.set(
    telegramContinueKey(updateId, segment),
    "1",
    "EX",
    TELEGRAM_CONTINUE_TTL,
    "NX",
  );
  return result === "OK";
}

// Whether a segment was already claimed - how a handoff whose request failed
// tells "never landed" from "landed but the answer was lost".
export async function isTelegramContinuationClaimed(
  updateId: number,
  segment: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  try {
    return (await r.exists(telegramContinueKey(updateId, segment))) === 1;
  } catch {
    return false;
  }
}

// ─── WhatsApp Runs ──────────────────────────────────────────────────────────
// Same shape as Telegram's: the newest message per instance is the active
// run (an older one aborts at its next step), and each segment of a long run
// starts once. Inbound dedupe lives in Postgres (InboundEvent), not here.

const WHATSAPP_ACTIVE_TTL = 600;
const WHATSAPP_CONTINUE_TTL = 600;

export async function setWhatsAppActive(
  instanceId: string,
  messageId: string,
): Promise<void> {
  const r = getRedis();
  if (!r) return;
  await r.set(
    `whatsapp-active:${instanceId}`,
    messageId,
    "EX",
    WHATSAPP_ACTIVE_TTL,
  );
}

export async function getWhatsAppActive(
  instanceId: string,
): Promise<string | null> {
  const r = getRedis();
  if (!r) return null;
  return r.get(`whatsapp-active:${instanceId}`);
}

function whatsAppContinueKey(messageId: string, segment: number): string {
  return `whatsapp-continue:${messageId}:${segment}`;
}

export async function claimWhatsAppContinuation(
  messageId: string,
  segment: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) return true;
  const result = await r.set(
    whatsAppContinueKey(messageId, segment),
    "1",
    "EX",
    WHATSAPP_CONTINUE_TTL,
    "NX",
  );
  return result === "OK";
}

export async function isWhatsAppContinuationClaimed(
  messageId: string,
  segment: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  try {
    return (await r.exists(whatsAppContinueKey(messageId, segment))) === 1;
  } catch {
    return false;
  }
}

// ─── Sliding-Window Rate Limiter ────────────────────────────────────────────

// Atomic check-and-record in one Lua script (Redis runs it single-threaded, so
// there's no check-then-act race across concurrent requests): drop timestamps
// older than the window, count what remains, and record the new request only
// when it's under the limit - so a rejected request never extends its own
// window. Sorted-set scores are request timestamps (ms); the key self-expires
// after the window so idle instances leave nothing behind.
const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxReq = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - windowMs)
local count = redis.call('ZCARD', key)
if count >= maxReq then
  return 0
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return 1
`;

/**
 * Distributed sliding-window rate limit shared across all server instances.
 * Returns true if the request is allowed, false if the limit is exceeded.
 *
 * Fail-open: if Redis is unconfigured or errors, returns true so an infra
 * hiccup can never block legitimate traffic. Callers wanting stricter degraded
 * behavior should gate on isRedisConfigured() and fall back themselves.
 */
export async function slidingWindowAllow(
  key: string,
  windowMs: number,
  maxRequests: number,
): Promise<boolean> {
  const r = getRedis();
  if (!r) return true;
  try {
    const now = Date.now();
    const member = `${now}-${crypto.randomUUID()}`;
    const result = await r.eval(
      RATE_LIMIT_LUA,
      1,
      `ratelimit:${key}`,
      String(now),
      String(windowMs),
      String(maxRequests),
      member,
    );
    return result === 1 || result === "1";
  } catch (err) {
    console.error("[redis] rate-limit check failed (allowing):", err);
    return true;
  }
}
