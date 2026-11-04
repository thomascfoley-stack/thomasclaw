import { after, NextResponse } from "next/server";
import { isSdrEnabled } from "~/server/sdr/access";
import { laneLimitsOf } from "~/server/sdr/lane-settings-db";
import { authorizeSdrPost } from "~/server/sdr/route-auth";
import { runSdrLane, type SdrRunRequest } from "~/server/sdr/runner";
import { sdrRunBodySchema } from "~/server/sdr/schedule";
import { currentSlot, slotKeyOf } from "~/server/sdr/slots";
import { jsonValueSchema } from "~/server/sdr/types";

// One SDR lane run (docs/sdr.md). QStash's per-lane schedules POST {lane}
// here (signed); the backstop sweep and Run now POST with the cron bearer.
// Acks at once and runs the lane in after(), inside this one function: a
// run never spans segments.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

function parseBody(raw: string) {
  try {
    const json = jsonValueSchema.safeParse(JSON.parse(raw));
    return json.success ? sdrRunBodySchema.safeParse(json.data) : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const auth = await authorizeSdrPost(request, rawBody, "run");
  if (!auth.ok) return auth.response;
  if (!isSdrEnabled()) {
    return NextResponse.json({ skipped: "disabled" }, { status: 200 });
  }

  const parsed = parseBody(rawBody);
  if (!parsed?.success) {
    // A signed delivery with a bad body never succeeds on retry: ack it.
    return NextResponse.json(
      { skipped: "bad_body" },
      { status: auth.via === "qstash" ? 200 : 400 },
    );
  }
  const body = parsed.data;
  const now = new Date();

  let req: SdrRunRequest;
  if (auth.via === "qstash" || !body.trigger) {
    // A scheduled fire: always live, never a canary limit, keyed by its slot
    // on the lane's own schedule.
    const limits = await laneLimitsOf();
    const slot = currentSlot(limits[body.lane], now);
    if (!slot)
      return NextResponse.json({ skipped: "no_slot" }, { status: 200 });
    req = {
      lane: body.lane,
      trigger: "schedule",
      mode: "live",
      slotKey: slotKeyOf(slot),
    };
  } else if (body.trigger === "backstop") {
    if (!body.slotKey) {
      return NextResponse.json({ skipped: "no_slot" }, { status: 400 });
    }
    req = {
      lane: body.lane,
      trigger: "backstop",
      mode: "live",
      slotKey: body.slotKey,
    };
  } else {
    req = {
      lane: body.lane,
      trigger: "manual",
      mode: body.mode ?? "dry_run",
      slotKey: `manual:${crypto.randomUUID()}`,
      limitOverride: body.limitOverride ?? null,
      startedByEmail: body.startedByEmail ?? null,
    };
  }

  after(async () => {
    try {
      const result = await runSdrLane(req);
      if (!result.ran) {
        console.warn(
          `[sdr] ${req.lane} ${req.trigger} not run: ${result.reason}`,
        );
      }
    } catch (error) {
      console.error(
        `[sdr] ${req.lane} run crashed: ${error instanceof Error ? error.message : "non-Error thrown"}`,
      );
    }
  });
  return NextResponse.json({ accepted: true, lane: req.lane }, { status: 202 });
}
