import { createHash } from "node:crypto";
import moment from "moment-timezone";
import type { HydraTextDocument } from "~/server/clients/hydradb";
import { extractEmails, peopleTag } from "~/server/knowledge/people";
import type { MemoryItem } from "./memory-payload";

// One pushed item as one document in the owner's memory, under a stable id
// (upsert), so a re-push of the same item replaces it and search, recall and
// the smoke break's briefing find what happened inside the platform next to
// everything else. Where the site has its own HydraDB, only that holds it.

const TITLE_MAX = 160;

const KIND_LABEL: Record<MemoryItem["kind"], string> = {
  message: "message",
  routine: "routine result",
  document: "document",
  failure: "failure",
  note: "note",
};

export function memoryItemHydraId(userId: string, item: MemoryItem): string {
  const key = item.id
    ? `${userId}\u0000${item.bot}\u0000${item.id}`
    : `${userId}\u0000${item.bot}\u0000${item.room ?? ""}\u0000${item.kind}\u0000${item.at ?? ""}\u0000${item.text}`;
  return `gb_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

function stamp(iso: string): string {
  return `${moment.utc(iso).format("YYYY-MM-DD HH:mm")} UTC`;
}

export function renderMemoryItemDocument(params: {
  userId: string;
  platform: string;
  item: MemoryItem;
  receivedAt: Date;
  // Leaves out the time of the push, which a repeat would change.
  steady?: boolean;
}): HydraTextDocument {
  const { item, platform } = params;
  const at = item.at ?? params.receivedAt.toISOString();
  const where = item.room ? `${item.bot} in ${item.room}` : item.bot;
  const by = item.author && item.author !== item.bot ? `, from ${item.author}` : "";
  const when = params.steady && !item.at ? "" : `, ${stamp(at)}`;
  const flat = item.text.replace(/\s+/g, " ");
  return {
    id: memoryItemHydraId(params.userId, item),
    type: `${platform.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${item.kind}`.slice(0, 60),
    title: `${where}: ${flat}`.slice(0, TITLE_MAX),
    timestamp: at,
    text: `${platform} ${KIND_LABEL[item.kind]}, ${where}${by}${when}.\n\n${item.text}`,
    ...(item.url ? { url: item.url } : {}),
    additionalMetadata: {
      entity: `agent_${item.kind}`,
      platform: platform.slice(0, 60),
      bot: item.bot.slice(0, 60),
      ...(item.room ? { room: item.room.slice(0, 60) } : {}),
      kind: item.kind,
      ...peopleTag(extractEmails(`${item.text} ${item.author ?? ""}`)),
    },
  };
}
