import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { canUseAssistantBrief } from "~/server/assistant/access";
import {
  CHAINED_SYNC_BUDGET_MS,
  MAX_CHAIN_HOPS,
  syncSourceChained,
} from "~/server/assistant/sources/continue";

// The chained run gets most of the 300s ceiling (see continue.ts).
export const maxDuration = 300;

const continueInput = z.object({
  sourceId: z.string().min(1).max(64),
  hop: z.number().int().min(1).max(MAX_CHAIN_HOPS),
});

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next run of a long Assistant source import, delivered by QStash on behalf
// of the run before it. Answers at once; the sync runs in after(). The source
// must still be active and its owner still let in by the Assistant gate, the
// same checks the sweep makes.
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
  const { sourceId, hop } = body.data;

  const source = await db.assistantSource.findUnique({
    where: { id: sourceId },
    select: {
      status: true,
      instance: {
        select: { user: { select: { email: true, emailVerified: true } } },
      },
    },
  });
  // 200, not an error: QStash would retry a 4xx/5xx, and there is nothing to
  // do for a source that was paused, removed or gated off since.
  if (
    source?.status !== "active" ||
    !canUseAssistantBrief(source.instance.user)
  ) {
    return Response.json({ continued: false });
  }

  after(() =>
    syncSourceChained({
      sourceId,
      trigger: "cron",
      deadlineAt: startedAt + CHAINED_SYNC_BUDGET_MS,
      hop,
    }).catch((error: unknown) => {
      console.error(
        `[assistant-sources] chained sync failed source=${sourceId} hop=${hop}`,
        error instanceof Error ? error.message : error,
      );
    }),
  );
  return Response.json({ continued: true }, { status: 202 });
}
