import { after, NextResponse } from "next/server";
import { db } from "~/server/clients/db";
import { authenticateAgentPass } from "~/server/office/agent-pass";
import { MAX_FEED_BYTES } from "~/server/office/feed-payload";
import { bearerOfficeToken } from "~/server/office/feed-token";
import { mirrorOfficeBots } from "~/server/office/hydra-mirror";
import { ingestFeedPush } from "~/server/office/ingest-feed";
import { mirrorLinesIntoSpaces } from "~/server/office/spaces/bot-lines";

// Bot Office feed (docs/bot-office.md): an outside agent pushes its
// status.json here with its agent pass (Office > Agents you brought). The
// floor reads the stored snapshot; after the reply, changed bots are mirrored
// into the owner's HydraDB collection and new lines into every space where
// the owner seated the bot with work sharing on.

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
      if (instance) {
        await mirrorOfficeBots({
          instanceId: instance.id,
          feedId: result.feedId,
          feedName: result.feedName,
          bots: result.changed,
          lines: result.lines,
          receivedAt: result.receivedAt,
        });
      }
      await mirrorLinesIntoSpaces({
        userId: result.userId,
        feedName: result.feedName,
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

// Pass check for the pushing side: 200 with the owner's last push, or 401.
export async function GET(request: Request) {
  const token = bearerOfficeToken(request.headers.get("authorization"));
  const auth = await authenticateAgentPass(token, "report");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status === 429 ? 200 : auth.status },
    );
  }
  const feed = await db.officeFeed.findUnique({
    where: { userId: auth.pass.userId },
    select: { receivedAt: true, pushCount: true },
  });
  return NextResponse.json({
    ok: true,
    name: auth.pass.name,
    scopes: auth.pass.scopes,
    pushCount: feed?.pushCount ?? 0,
    receivedAt: feed?.receivedAt?.toISOString() ?? null,
  });
}
