import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { env } from "~/env";
import {
  CHAINED_TURN_BUDGET_MS,
  MAX_TURN_HOPS,
  backfillTurnsChained,
} from "~/server/api/routers/trustclaw/turn-backfill";

export const maxDuration = 300;

const continueInput = z.object({
  instanceId: z.string().min(1).max(64),
  hop: z.number().int().min(1).max(MAX_TURN_HOPS),
});

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next pass of an instance's chat-history backfill into HydraDB, delivered by
// QStash on behalf of the pass before it (turn-backfill.ts). Answers at once;
// the pass runs in after() and stops by itself once the history is done.
export async function POST(request: Request) {
  const startedAt = Date.now();
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const body = continueInput.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }
  const { instanceId, hop } = body.data;
  after(() =>
    backfillTurnsChained({
      instanceId,
      deadlineAt: startedAt + CHAINED_TURN_BUDGET_MS,
      hop,
    }).catch((error: unknown) => {
      console.error(
        `[turn-backfill] chained pass failed for ${instanceId} hop=${hop}`,
        error instanceof Error ? error.message : error,
      );
    }),
  );
  return Response.json({ continued: true }, { status: 202 });
}
