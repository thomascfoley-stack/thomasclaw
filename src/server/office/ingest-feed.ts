import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import {
  MAX_FEED_BYTES,
  normalizeFeedPayload,
  officeFeedPayload,
} from "./feed-payload";
import { hashOfficeToken } from "./feed-token";
import {
  changedOfficeBots,
  newOfficeLines,
  type OfficeLine,
} from "./hydra-mirror";
import { parseFeedSnapshot } from "./load-office";
import type { OfficeBot } from "./office-bot.schema";

// One push from an outside platform: authenticate the bearer token by its
// hash, validate the status.json body, replace the stored snapshot. Rejected
// bodies are recorded on the row (lastError) so the connect card can say why.

export type FeedPushResult =
  | { ok: false; status: 401 | 400 | 413 | 422; error: string }
  | {
      ok: true;
      feedId: string;
      feedName: string;
      userId: string;
      bots: number;
      receivedAt: Date;
      changed: OfficeBot[];
      lines: OfficeLine[];
    };

async function reject(
  feedId: string,
  status: 400 | 413 | 422,
  error: string,
): Promise<FeedPushResult> {
  await db.officeFeed.update({
    where: { id: feedId },
    data: { lastError: error.slice(0, 500), lastErrorAt: new Date() },
  });
  return { ok: false, status, error };
}

export async function ingestFeedPush(params: {
  token: string | null;
  body: string;
  now?: Date;
}): Promise<FeedPushResult> {
  if (!params.token) {
    return { ok: false, status: 401, error: "Missing office_ bearer token" };
  }
  const feed = await db.officeFeed.findUnique({
    where: { tokenHash: hashOfficeToken(params.token) },
    select: { id: true, name: true, userId: true, snapshot: true },
  });
  if (!feed) {
    return { ok: false, status: 401, error: "Unknown or rotated token" };
  }
  if (Buffer.byteLength(params.body, "utf8") > MAX_FEED_BYTES) {
    return reject(feed.id, 413, `Body is over ${MAX_FEED_BYTES} bytes`);
  }

  let parsed: ReturnType<typeof officeFeedPayload.safeParse>;
  try {
    parsed = officeFeedPayload.safeParse(JSON.parse(params.body));
  } catch {
    return reject(feed.id, 400, "Body is not valid JSON");
  }
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return reject(
      feed.id,
      422,
      `Not a status snapshot: ${issue ? `${issue.path.join(".") || "body"} ${issue.message}` : "invalid"}`,
    );
  }

  const snapshot = normalizeFeedPayload(parsed.data);
  const previous = feed.snapshot ? parseFeedSnapshot(feed.snapshot) : null;
  const receivedAt = params.now ?? new Date();
  await db.officeFeed.update({
    where: { id: feed.id },
    data: {
      snapshot,
      generatedAt: snapshot.generatedAt
        ? moment(snapshot.generatedAt).toDate()
        : null,
      receivedAt,
      pushCount: { increment: 1 },
      lastError: null,
      lastErrorAt: null,
    },
  });

  return {
    ok: true,
    feedId: feed.id,
    feedName: feed.name,
    userId: feed.userId,
    bots: snapshot.bots.length,
    receivedAt,
    changed: changedOfficeBots(previous?.bots ?? [], snapshot.bots),
    lines: newOfficeLines(previous?.bots ?? [], snapshot.bots),
  };
}
