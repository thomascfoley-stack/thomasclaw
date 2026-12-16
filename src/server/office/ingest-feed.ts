import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import { authenticateAgentPass, touchAgentPass } from "./agent-pass";
import {
  MAX_FEED_BYTES,
  normalizeFeedPayload,
  officeFeedPayload,
} from "./feed-payload";
import {
  changedOfficeBots,
  newOfficeLines,
  type OfficeLine,
} from "./hydra-mirror";
import { parseFeedSnapshot } from "./load-office";
import type { OfficeBot } from "./office-bot.schema";

// One push from an outside agent: authenticate its pass (live, not expired,
// allowed to report, not pushing too often), validate the status.json body,
// replace the owner's stored snapshot. Rejected bodies are recorded on the
// feed row (lastError) so the card can say why.

export type FeedPushResult =
  | { ok: false; status: 401 | 403 | 429 | 400 | 413 | 422; error: string }
  | {
      ok: true;
      feedId: string;
      feedName: string;
      userId: string;
      bots: number;
      // Every bot in the push, changed or not.
      current: OfficeBot[];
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
  const now = params.now ?? new Date();
  const auth = await authenticateAgentPass(params.token, "report", now);
  if (!auth.ok) return auth;
  const { pass } = auth;
  const feed =
    (await db.officeFeed.findUnique({
      where: { userId: pass.userId },
      select: { id: true, name: true, userId: true, snapshot: true },
    })) ??
    (await db.officeFeed.create({
      data: { userId: pass.userId, name: pass.name },
      select: { id: true, name: true, userId: true, snapshot: true },
    }));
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
  await Promise.all([
    db.officeFeed.update({
      where: { id: feed.id },
      data: {
        name: pass.name,
        snapshot,
        generatedAt: snapshot.generatedAt
          ? moment(snapshot.generatedAt).toDate()
          : null,
        receivedAt: now,
        pushCount: { increment: 1 },
        lastError: null,
        lastErrorAt: null,
      },
    }),
    touchAgentPass(pass.id, now),
  ]);

  return {
    ok: true,
    feedId: feed.id,
    feedName: pass.name,
    userId: feed.userId,
    bots: snapshot.bots.length,
    current: snapshot.bots,
    receivedAt: now,
    changed: changedOfficeBots(previous?.bots ?? [], snapshot.bots),
    lines: newOfficeLines(previous?.bots ?? [], snapshot.bots),
  };
}
