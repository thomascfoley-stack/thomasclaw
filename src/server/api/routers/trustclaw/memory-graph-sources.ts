import { db } from "~/server/clients/db";
import type { MemorySourceKind } from "./getHydraGraph.schema";

// Where a piece of HydraDB evidence came from, worked out from the ids we
// mint ourselves (`turn_`, `act_`, `ksurl_`, `asrc_`, ...). Connected-app
// records (`asrc_<hash>`) and app content the agent ingested (`ksapp_<hash>`)
// don't say their app in the id, so those are looked up in Neon (the Sources
// ledger and the KnowledgeSource rows), which hold ids and kinds, never content.

const ASSISTANT_RECORD_ID = /^asrc_[0-9a-f]{32}/;
const KNOWLEDGE_SOURCE_ID = /^ks(?:app|url)_[0-9a-f]{32}/;

const PREFIX_KINDS: Array<[string, MemorySourceKind]> = [
  ["mem_", "memory"],
  ["turn_", "chat"],
  ["act_", "activity"],
  ["ks_", "file"],
  ["ksurl_", "file"],
  ["ksapp_", "file"],
  ["office_", "office"],
  ["gb_", "office"],
  ["smoke_", "office"],
];

// HydraDB document types we write (`HydraTextDocument.type`): the toolkit slug
// for connected-app records, our own names for the rest.
const DOCUMENT_TYPE_KINDS: Record<string, MemorySourceKind> = {
  gmail: "mail",
  googlecalendar: "calendar",
  slack: "slack",
  fireflies: "meeting",
  hubspot: "crm",
  conversation_turn: "chat",
  app_activity: "activity",
  webpage: "file",
  office_bot: "office",
  office_smoke_break: "office",
};

export function assistantRecordId(id: string | undefined): string | null {
  return id?.match(ASSISTANT_RECORD_ID)?.[0] ?? null;
}

export function knowledgeSourceId(id: string | undefined): string | null {
  return id?.match(KNOWLEDGE_SOURCE_ID)?.[0] ?? null;
}

// The kind an id names on its own; null for connected-app records (look them
// up) and for ids we didn't mint.
export function sourceKindForId(
  id: string | undefined,
): MemorySourceKind | null {
  if (!id) return null;
  for (const [prefix, kind] of PREFIX_KINDS) {
    if (id.startsWith(prefix)) return kind;
  }
  return null;
}

// A shared space's collection holds only what members and their bots put
// there (`space_<kind>_<id>`, office/spaces/documents.ts). What bots reported
// reads as Bot Office; notes and shared source records are plain knowledge,
// since a shared record's id is a hash that doesn't name its app.
const SPACE_OFFICE_PREFIXES = [
  "space_line_",
  "space_bot_line",
  "space_smoke",
  "space_result_",
];

export function spaceSourceKindForId(id: string | undefined): MemorySourceKind {
  if (!id) return "knowledge";
  return SPACE_OFFICE_PREFIXES.some((prefix) => id.startsWith(prefix))
    ? "office"
    : "knowledge";
}

// A space search hit says more than its id: the document type, and for a
// shared source record the source kind it was copied from.
export function spaceSourceKindForDocument(
  type: string | undefined,
  source: string | undefined,
): MemorySourceKind {
  if (type === "space_source_record" && source) {
    return sourceKindForAssistantKind(source);
  }
  return spaceSourceKindForId(type);
}

export function sourceKindForDocumentType(
  type: string | undefined,
): MemorySourceKind | null {
  if (!type) return null;
  return DOCUMENT_TYPE_KINDS[type.trim().toLowerCase()] ?? null;
}

// The ingestion pipeline's source kinds (`assistant_source.kind`).
export function sourceKindForAssistantKind(kind: string): MemorySourceKind {
  if (kind.startsWith("gmail")) return "mail";
  if (kind.startsWith("googlecalendar")) return "calendar";
  if (kind.startsWith("slack")) return "slack";
  if (kind.startsWith("fireflies")) return "meeting";
  if (kind.startsWith("hubspot")) return "crm";
  return "knowledge";
}

// Knowledge sources (Settings → Knowledge sources): app content the agent
// ingested is filed under its app (Gmail is mail, Slack is Slack, ...);
// files, links and other apps are "Files & links".
export function sourceKindForKnowledgeSource(
  kind: string,
  appType: string | null,
): MemorySourceKind {
  if (kind === "app")
    return sourceKindForDocumentType(appType ?? undefined) ?? "file";
  return "file";
}

// HydraDB names a connector provider on entities it read through one.
export function sourceKindForProvider(
  provider: string | undefined,
): MemorySourceKind | null {
  if (!provider) return null;
  const p = provider.trim().toLowerCase();
  if (p.includes("gmail") || p.includes("mail")) return "mail";
  if (p.includes("calendar")) return "calendar";
  if (p.includes("slack")) return "slack";
  if (p.includes("fireflies") || p.includes("meet")) return "meeting";
  if (p.includes("hubspot")) return "crm";
  return null;
}

const LOOKUP_BATCH = 1000;

// asrc_ id -> kind, for the ids the instance's ledger knows. Unknown ids are
// simply absent; a failed lookup degrades to "knowledge" upstream rather than
// failing the whole graph.
export async function lookupAssistantRecordKinds(
  instanceId: string,
  hydraIds: string[],
): Promise<Map<string, MemorySourceKind>> {
  const out = new Map<string, MemorySourceKind>();
  const unique = [...new Set(hydraIds)];
  for (let i = 0; i < unique.length; i += LOOKUP_BATCH) {
    const rows = await db.assistantSourceRecord.findMany({
      where: { instanceId, hydraId: { in: unique.slice(i, i + LOOKUP_BATCH) } },
      select: { hydraId: true, source: { select: { kind: true } } },
    });
    for (const row of rows) {
      out.set(row.hydraId, sourceKindForAssistantKind(row.source.kind));
    }
  }
  return out;
}

// The chunk ids the mapping above didn't place, as shapes only: the first
// segment when it reads like one of our prefixes, else <id>, plus how many
// segments and characters it has. Enough to extend the mapping, with no
// content in the log.
export function unknownChunkShapes(
  chunkIds: Array<string | undefined>,
): string | null {
  if (chunkIds.length === 0) return null;
  const counts = new Map<string, number>();
  for (const id of chunkIds) {
    let shape = "(no chunk id)";
    if (id) {
      const parts = id.split(/[_:.-]/);
      const first = parts[0] ?? "";
      const head = /^[a-z]{1,12}$/.test(first) ? first : "<id>";
      shape = `${head} (${parts.length} parts, ${id.length} chars)`;
    }
    counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([shape, n]) => `${shape} x${n}`)
    .join(", ");
  return `${chunkIds.length} knowledge relations with no known source; chunk ids: ${top}`;
}

// ksapp_/ksurl_ id -> kind, for the instance's knowledge sources.
export async function lookupKnowledgeSourceKinds(
  instanceId: string,
  hydraIds: string[],
): Promise<Map<string, MemorySourceKind>> {
  const out = new Map<string, MemorySourceKind>();
  const unique = [...new Set(hydraIds)];
  for (let i = 0; i < unique.length; i += LOOKUP_BATCH) {
    const rows = await db.knowledgeSource.findMany({
      where: { instanceId, hydraId: { in: unique.slice(i, i + LOOKUP_BATCH) } },
      select: { hydraId: true, kind: true, appType: true },
    });
    for (const row of rows) {
      out.set(row.hydraId, sourceKindForKnowledgeSource(row.kind, row.appType));
    }
  }
  return out;
}
