import { after, NextResponse } from "next/server";
import { db } from "~/server/clients/db";
import { MAX_FEED_BYTES } from "~/server/office/feed-payload";
import { bearerOfficeToken, hashOfficeToken } from "~/server/office/feed-token";
import { mirrorOfficeBots } from "~/server/office/hydra-mirror";
import { ingestFeedPush } from "~/server/office/ingest-feed";

// Bot Office feed (docs/bot-office.md): an outside agent platform pushes its
// status.json here with the bearer token from Office > Feed. The floor reads
// the stored snapshot; changed bots are mirrored into HydraDB after the reply.

export async function POST(request: Request) {
  const token = bearerOfficeToken(request.headers.get("authorization"));
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (token && declared > MAX_FEED_BYTES) {
    return NextResponse.json(
      { ok: false, error: `Body is over ${MAX_FEED_BYTES} bytes` },
      { status: 413 },
    );
  }

  const result = await ingestFeedPush({ token, body: await request.text() });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status },
    );
  }

  if (result.changed.length || result.lines.length) {
    after(async () => {
      const instance = await db.composioClawInstance.findUnique({
        where: { userId: result.userId },
        select: { id: true },
      });
      if (!instance) return;
      await mirrorOfficeBots({
        instanceId: instance.id,
        feedId: result.feedId,
        feedName: result.feedName,
        bots: result.changed,
        lines: result.lines,
        receivedAt: result.receivedAt,
      });
    });
  }

  return NextResponse.json({
    ok: true,
    bots: result.bots,
    changed: result.changed.length,
    remembered: result.lines.length,
    receivedAt: result.receivedAt.toISOString(),
  });
}

// Token check for the pushing side: 200 with the feed's last push, or 401.
export async function GET(request: Request) {
  const token = bearerOfficeToken(request.headers.get("authorization"));
  const feed = token
    ? await db.officeFeed.findUnique({
        where: { tokenHash: hashOfficeToken(token) },
        select: { name: true, receivedAt: true, pushCount: true },
      })
    : null;
  if (!feed) {
    return NextResponse.json(
      { ok: false, error: "Unknown or rotated token" },
      { status: 401 },
    );
  }
  return NextResponse.json({
    ok: true,
    name: feed.name,
    pushCount: feed.pushCount,
    receivedAt: feed.receivedAt?.toISOString() ?? null,
  });
}
