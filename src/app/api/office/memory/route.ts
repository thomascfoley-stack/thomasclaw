import { after, NextResponse } from "next/server";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { bearerOfficeToken } from "~/server/office/feed-token";
import { keepMemoryItems } from "~/server/office/keep-in-memory";
import {
  ingestMemoryPush,
  mirrorMemoryItems,
} from "~/server/office/memory-ingest";
import { MAX_MEMORY_BYTES } from "~/server/office/memory-payload";

// Bot Office memory ingest (docs/bot-office.md): an outside agent pushes
// everything that happens inside its platform (messages, routine results,
// documents, failures) with its agent pass. Items go into the owner's memory
// under stable ids, so repeats replace: the built-in one, or the site's own
// HydraDB, which gets them after the reply.

export async function POST(request: Request) {
  const token = bearerOfficeToken(request.headers.get("authorization"));
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (token && declared > MAX_MEMORY_BYTES) {
    return NextResponse.json(
      { ok: false, error: `Body is over ${MAX_MEMORY_BYTES} bytes` },
      { status: 413 },
    );
  }

  const result = await ingestMemoryPush({ token, body: await request.text() });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status },
    );
  }

  if (!isHydraConfigured()) {
    const { kept, note } = await keepMemoryItems(result);
    return NextResponse.json({
      ok: true,
      accepted: kept,
      dropped: result.dropped + result.items.length - kept,
      ...(note ? { note } : {}),
      receivedAt: result.receivedAt.toISOString(),
    });
  }

  after(async () => {
    await mirrorMemoryItems({
      userId: result.userId,
      feedName: result.feedName,
      items: result.items,
      receivedAt: result.receivedAt,
    });
  });

  return NextResponse.json({
    ok: true,
    accepted: result.items.length,
    dropped: result.dropped,
    receivedAt: result.receivedAt.toISOString(),
  });
}
