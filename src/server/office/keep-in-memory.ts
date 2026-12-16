import "server-only";
import { db } from "~/server/clients/db";
import type { HydraTextDocument } from "~/server/clients/hydradb";
import {
  getItems,
  instanceOwner,
  MemoryOwnerGoneError,
  type NewDocument,
  type SavedDocument,
  saveDocuments,
  storedIds,
} from "~/server/memory";
import {
  MAX_LINES_PER_PUSH,
  newOfficeLines,
  officeBotHydraId,
  renderOfficeBotDocument,
  renderOfficeLineDocument,
} from "./hydra-mirror";
import { renderMemoryItemDocument } from "./memory-documents";
import type { MemoryItem } from "./memory-payload";
import type { OfficeBot } from "./office-bot.schema";

// What outside agents push, in the owner's built-in memory. It is saved before
// the reply, so that the reply can say how much of it was really kept. Where
// the site has its own HydraDB it goes there instead (mirrorMemoryItems,
// mirrorOfficeBots).

// A bot that reports every few seconds is written at most this often.
const BOT_EVERY_MS = 10 * 60_000;

export type Kept = {
  // Held in memory now, also what was already there.
  kept: number;
  // Of those, the ones that brought something new.
  written: number;
  // Why the rest wasn't kept, for the agent that pushed it.
  note?: string;
};

const NO_MEMORY =
  "This account has no agent yet, so there is no memory to store this in.";

function outcome(results: SavedDocument[]): Kept {
  const refused = results.filter((result) => !result.saved);
  const reasons = [...new Set(refused.map((result) => result.error))].filter(
    Boolean,
  );
  return {
    kept: results.length - refused.length,
    written: results.filter((r) => r.saved && !r.unchanged).length,
    ...(refused.length > 0
      ? {
          note: `${refused.length} of ${results.length} weren't stored. ${reasons.join(" ")}`,
        }
      : {}),
  };
}

// The oldest make room for new ones: a time in the future would stay forever.
function autoDocument(doc: HydraTextDocument, receivedAt: Date): NewDocument {
  const at = new Date(doc.timestamp);
  return {
    id: doc.id,
    title: doc.title,
    type: doc.type,
    text: doc.text,
    url: doc.url,
    at: at < receivedAt ? at : receivedAt,
    metadata: doc.additionalMetadata,
    auto: true,
  };
}

async function instanceIdOf(userId: string): Promise<string | null> {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true },
  });
  return instance?.id ?? null;
}

export async function keepMemoryItems(params: {
  userId: string;
  feedName: string;
  items: MemoryItem[];
  receivedAt: Date;
}): Promise<Kept> {
  const { userId, receivedAt } = params;
  const instanceId = await instanceIdOf(userId);
  if (!instanceId) return { kept: 0, written: 0, note: NO_MEMORY };
  const documents = params.items.map((item) =>
    autoDocument(
      renderMemoryItemDocument({
        userId,
        platform: params.feedName,
        item,
        receivedAt,
        steady: true,
      }),
      receivedAt,
    ),
  );
  let result: Kept;
  try {
    result = outcome(await saveDocuments(instanceOwner(instanceId), documents));
  } catch (error) {
    if (!(error instanceof MemoryOwnerGoneError)) throw error;
    return { kept: 0, written: 0, note: NO_MEMORY };
  }
  if (result.kept > 0) {
    await db.officeFeed.updateMany({
      where: { userId },
      data: {
        memoryCount: { increment: result.written },
        lastMemoryAt: receivedAt,
      },
    });
  }
  return result;
}

// The bots of a status push: one document for each, and one for each line of
// what it did or waits for, once a day. Answers about the lines. Never throws:
// the push itself already succeeded.
export async function keepOfficeBots(params: {
  userId: string;
  feedId: string;
  feedName: string;
  bots: OfficeBot[];
  receivedAt: Date;
}): Promise<Kept> {
  const { feedId, feedName, receivedAt } = params;
  const nothing = { kept: 0, written: 0 };
  try {
    const instanceId = await instanceIdOf(params.userId);
    if (!instanceId) return nothing;
    const owner = instanceOwner(instanceId);
    const idOf = (bot: OfficeBot) => officeBotHydraId(feedId, bot.id);
    const stored = await getItems(owner, "document", params.bots.map(idOf));
    const recent = new Set(
      stored
        .filter(
          (item) =>
            receivedAt.getTime() - item.updatedAt.getTime() < BOT_EVERY_MS,
        )
        .map((item) => item.id),
    );
    const due = params.bots.filter((bot) => !recent.has(idOf(bot)));
    if (due.length === 0) return nothing;

    const lines = new Map(
      newOfficeLines([], due, Infinity).map((line) => {
        const doc = renderOfficeLineDocument({
          feedId,
          feedName,
          line,
          receivedAt,
          daily: true,
        });
        return [doc.id, doc];
      }),
    );
    const known = await storedIds(owner, "document", [...lines.keys()]);
    const fresh = [...lines.values()]
      .filter((doc) => !known.has(doc.id))
      .slice(0, MAX_LINES_PER_PUSH);
    const bots = due.map((bot) =>
      renderOfficeBotDocument({
        feedId,
        feedName,
        bot,
        receivedAt,
        steady: true,
      }),
    );
    const results = await saveDocuments(
      owner,
      [...fresh, ...bots].map((doc) => autoDocument(doc, receivedAt)),
    );
    return outcome(results.slice(0, fresh.length));
  } catch (error) {
    if (!(error instanceof MemoryOwnerGoneError)) {
      console.error(
        `[office] couldn't save what the bots of ${params.userId} did: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return nothing;
  }
}
