import "server-only";
import { TRPCError } from "@trpc/server";
import { isRedisConfigured, slidingWindowAllow } from "~/server/clients/redis";

// How often one account may open invite links, so that nobody guesses them.
// Redis counts over all instances, this process alone without it.

const WINDOW_MS = 60_000;
const MAX_TRIES = 30;
const MAX_ACCOUNTS = 10_000;
const tries = new Map<string, number[]>();

function allowHere(userId: string, now: number): boolean {
  const recent = (tries.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_TRIES) return false;
  if (!tries.has(userId) && tries.size >= MAX_ACCOUNTS) tries.clear();
  tries.set(userId, [...recent, now]);
  return true;
}

export async function limitInviteTries(userId: string): Promise<void> {
  const allowed = isRedisConfigured()
    ? await slidingWindowAllow(`space-invite:${userId}`, WINDOW_MS, MAX_TRIES)
    : allowHere(userId, Date.now());
  if (!allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many invite links opened. Wait a minute and try again.",
    });
  }
}
