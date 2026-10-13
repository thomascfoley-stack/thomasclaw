import "server-only";

import { z } from "zod";
import { env } from "~/env";
import { publishQstashMessage } from "~/server/clients/qstash";
import { RADAR_TIMING } from "./config";
import { radarBaseUrl, radarQstashEnabled, radarRouteUrl } from "./runtime";
import { TICK_SOURCES, type TickSource } from "./types";

// Fresh-function dispatch of the Radar tick (docs/competitor-radar.md 1.3).
// delaySec 0 → authenticated self-dispatch POST to /api/radar/tick (the
// pattern /api/cron/trustclaw uses for /execute): a new 300 s function picks
// up the work. delaySec > 0 → a delayed QStash message when QStash is
// configured, otherwise a no-op (the next cron hit, webhook or Sync now
// continues the work).

export const radarTickBodySchema: z.ZodType<{
  source: TickSource;
  reason?: string;
  pollAll?: boolean;
}> = z.object({
  source: z.enum(TICK_SOURCES),
  reason: z.string().max(200).optional(),
  pollAll: z.boolean().optional(),
});

const REARM_BUCKET_MS = 600_000;

export async function requestRadarTick(a: {
  delaySec: number;
  reason: string;
  depth?: number;
  pollAll?: boolean;
}): Promise<boolean> {
  const reason = a.reason.slice(0, 200);
  if (a.delaySec > 0) {
    if (!radarQstashEnabled()) return false;
    const fireAt = Date.now() + a.delaySec * 1000;
    const published = await publishQstashMessage({
      destination: radarRouteUrl("tick"),
      body: JSON.stringify({ source: "qstash" }),
      notBefore: new Date(fireAt),
      deduplicationId: `radar-tick:${Math.floor(fireAt / REARM_BUCKET_MS)}`,
    });
    return published !== null;
  }

  const depth = a.depth ?? 0;
  if (depth >= RADAR_TIMING.maxTickChain) {
    console.warn(
      `[radar] tick dispatch refused: chain depth ${depth} (${reason})`,
    );
    return false;
  }
  if (radarBaseUrl() === null) {
    console.warn(
      `[radar] tick dispatch refused: NEXT_PUBLIC_APP_URL unset (${reason})`,
    );
    return false;
  }
  const secret = env.CRON_SECRET;
  if (typeof secret !== "string" || secret.length === 0) {
    console.warn(
      `[radar] tick dispatch refused: CRON_SECRET missing (${reason})`,
    );
    return false;
  }
  try {
    const res = await fetch(radarRouteUrl("tick"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        "X-Radar-Tick-Depth": String(depth + 1),
      },
      body: JSON.stringify({ source: "self", reason, pollAll: !!a.pollAll }),
      signal: AbortSignal.timeout(RADAR_TIMING.selfDispatchAckTimeoutMs),
    });
    if (!res.ok) {
      console.warn(`[radar] tick dispatch failed: ${res.status} (${reason})`);
      return false;
    }
    return true;
  } catch (error) {
    const name = error instanceof Error ? error.name : "error";
    console.warn(`[radar] tick dispatch failed: ${name} (${reason})`);
    return false;
  }
}
