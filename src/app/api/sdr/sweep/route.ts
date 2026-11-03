import { after, NextResponse } from "next/server";
import { isSdrEnabled } from "~/server/sdr/access";
import { authorizeSdrBearer, authorizeSdrPost } from "~/server/sdr/route-auth";
import { sweepSdr } from "~/server/sdr/schedule";

// The SDR backstop (docs/sdr.md): the daily Vercel cron (GET), the worker's
// timer or a manual bearer call. Runs each unpaused lane's missed slot of
// today once, closes runs whose function was stopped, and re-arms the
// lanes' QStash schedules.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function schedule(): void {
  after(async () => {
    try {
      const res = await sweepSdr(new Date());
      if (res.dispatched.length > 0 || res.closed > 0) {
        console.warn(
          `[sdr] sweep: dispatched ${res.dispatched.join(",") || "none"}, closed ${res.closed} stale run(s)`,
        );
      }
    } catch (error) {
      console.error(
        `[sdr] sweep failed: ${error instanceof Error ? error.message : "non-Error thrown"}`,
      );
    }
  });
}

export async function GET(request: Request) {
  const auth = authorizeSdrBearer(request);
  if (!auth.ok) return auth.response;
  if (!isSdrEnabled()) return NextResponse.json({ skipped: "disabled" });
  schedule();
  return NextResponse.json({ accepted: true }, { status: 202 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const auth = await authorizeSdrPost(request, rawBody, "sweep");
  if (!auth.ok) return auth.response;
  if (!isSdrEnabled()) return NextResponse.json({ skipped: "disabled" });
  schedule();
  return NextResponse.json({ accepted: true }, { status: 202 });
}
