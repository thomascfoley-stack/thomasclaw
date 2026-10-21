import { db } from "~/server/clients/db";

// Background-run tracking.
//
// Visibility (which sessions have a run in flight) lives in the DB
// (Conversation.activeRunStartedAt) so it works across processes and
// serverless instances. Abort controllers are in-memory and only reach a run
// in the same process; /api/chat/stop reaches runs elsewhere through a Redis
// flag the run polls (see requestRunAbort).

// A run older than this is considered dead regardless of the DB flag
// (function crashed/froze before clearing it).
export const RUN_STALE_MS = 5 * 60 * 1000;

const STOP_WAIT_POLL_MS = 500;

// On globalThis, not module scope: /api/chat and /api/chat/stop are separate
// route bundles, and a module-level Map can be instantiated once per bundle
// (and again on every dev HMR reload), leaving stop looking at an empty Map.
const globalForRuns = globalThis as typeof globalThis & {
  runControllers: Map<string, AbortController> | undefined;
};
globalForRuns.runControllers ??= new Map<string, AbortController>();
const controllers = globalForRuns.runControllers;

// Atomically claim the session's run slot. Returns null when another run is
// already in flight (fresh flag) - the conditional update makes concurrent
// claims race-safe: exactly one wins.
export async function tryClaimRun(
  conversationId: string,
): Promise<{ controller: AbortController; claimedAt: Date } | null> {
  const claimedAt = new Date();
  const claimed = await db.conversation.updateMany({
    where: {
      id: conversationId,
      OR: [
        { activeRunStartedAt: null },
        { activeRunStartedAt: { lt: new Date(Date.now() - RUN_STALE_MS) } },
      ],
    },
    data: { activeRunStartedAt: claimedAt },
  });
  if (claimed.count === 0) {
    return null;
  }
  const controller = new AbortController();
  controllers.set(conversationId, controller);
  return { controller, claimedAt };
}

// Pass a segmented run's slot to its next segment (see run-segments.ts). The
// claim is re-stamped (keeping it fresh past RUN_STALE_MS for the whole chain)
// only while the handing-off segment still holds it, so a stop or a stale
// takeover in between ends the chain instead of being overwritten.
export async function handOffRun(
  conversationId: string,
  fromClaimedAt: Date,
): Promise<{ controller: AbortController; claimedAt: Date } | null> {
  const claimedAt = new Date();
  const moved = await db.conversation.updateMany({
    where: { id: conversationId, activeRunStartedAt: fromClaimedAt },
    data: { activeRunStartedAt: claimedAt },
  });
  if (moved.count === 0) {
    return null;
  }
  const controller = new AbortController();
  controllers.set(conversationId, controller);
  return { controller, claimedAt };
}

// Drops a handed-off segment's controller without touching the claim. The
// next segment may run in this same process and has already registered its
// own controller under the conversation id - only remove ours.
export function releaseLocalController(
  conversationId: string,
  controller: AbortController,
): void {
  if (controllers.get(conversationId) === controller) {
    controllers.delete(conversationId);
  }
}

// With claimedAt, only THIS run's claim is released: a run that outlived
// RUN_STALE_MS (its slot legitimately re-claimed by a successor) can no longer
// clear the successor's flag on its way out and open the door to a third
// concurrent run. Without claimedAt (chat/stop), the clear is unconditional by
// design - stop must always release.
export async function markRunEnded(
  conversationId: string,
  claimedAt?: Date,
): Promise<void> {
  controllers.delete(conversationId);
  await db.conversation
    .updateMany({
      where: {
        id: conversationId,
        ...(claimedAt ? { activeRunStartedAt: claimedAt } : {}),
      },
      data: { activeRunStartedAt: null },
    })
    .catch((err) => {
      // Best-effort (don't rethrow - the run already finished), but not silent:
      // a failure here strands the run flag until RUN_STALE_MS, blocking the
      // conversation. Surface it so DB trouble is visible to operators.
      console.error(
        `[run-registry] failed to clear run flag for ${conversationId}:`,
        err instanceof Error ? err.message : err,
      );
    });
}

export function abortRun(conversationId: string): boolean {
  const controller = controllers.get(conversationId);
  if (controller) {
    controller.abort();
    controllers.delete(conversationId);
    return true;
  }
  return false;
}

// Resolves true once the run claimed at claimedAt has released its slot, false
// if it's still holding it after timeoutMs.
export async function waitForRunEnd(
  conversationId: string,
  claimedAt: Date,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const row = await db.conversation.findUnique({
      where: { id: conversationId },
      select: { activeRunStartedAt: true },
    });
    if (row?.activeRunStartedAt?.getTime() !== claimedAt.getTime()) {
      return true;
    }
    if (Date.now() + STOP_WAIT_POLL_MS > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, STOP_WAIT_POLL_MS));
  }
}

export function isRunActiveHere(conversationId: string): boolean {
  return controllers.has(conversationId);
}

export function runIsFresh(startedAt: Date | null): boolean {
  return !!startedAt && Date.now() - startedAt.getTime() < RUN_STALE_MS;
}
