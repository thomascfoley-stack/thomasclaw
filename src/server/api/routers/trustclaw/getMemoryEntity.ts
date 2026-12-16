import { TRPCError } from "@trpc/server";
import moment from "moment-timezone";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraQuery,
  isHydraConfigured,
  type HydraAuth,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import { ULTRA_AGENT_COLLECTION } from "~/server/ultra-agent/collections";
import { loadUltraAgentAuth } from "~/server/ultra-agent/credentials";
import { effectiveBucket } from "./agent/tools/hydra-memory";
import { listInstanceBuckets } from "./bucket-service";
import {
  getMemoryEntityInput,
  type EntityDocumentHit,
  type EntityMemoryHit,
  type GetMemoryEntityOutput,
} from "./getMemoryEntity.schema";
import { shortenSnippet } from "./memory-graph-build";
import { builtInNode } from "./memory-graph-node";
import {
  assistantRecordId,
  sourceKindForAssistantKind,
  sourceKindForDocumentType,
  sourceKindForId,
  spaceSourceKindForDocument,
} from "./memory-graph-sources";
import {
  requireSpaceMember,
  spaceCollection,
} from "~/server/office/spaces/access";

const MEMORY_RESULTS = 8;
const DOCUMENT_RESULTS = 12;
const SNIPPET_CHARS = 280;

function namesEntity(text: string, entity: string): boolean {
  return text.toLowerCase().includes(entity.toLowerCase());
}

// Texts that name the entity first, then HydraDB's relevance order.
function mentionsFirst<T extends { mentions: boolean }>(items: T[]): T[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort(
      (a, b) => Number(b.item.mentions) - Number(a.item.mentions) || a.i - b.i,
    )
    .map(({ item }) => item);
}

// The same list for a shared space: its documents only (a space has no
// memories), read from the collection of the membership just checked.
async function spaceEntity(
  collection: string,
  entity: string,
): Promise<GetMemoryEntityOutput> {
  let hits: HydraSearchHit[];
  try {
    hits = (
      await hydraQuery({
        query: entity,
        type: "knowledge",
        collection,
        maxResults: DOCUMENT_RESULTS,
        mode: "fast",
      })
    ).hits;
  } catch (err) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: `Couldn't search for ${entity}: ${
        err instanceof Error ? err.message : "unknown error"
      }`,
    });
  }
  const byDocument = new Map<string, EntityDocumentHit>();
  for (const hit of hits) {
    const id = hit.sourceId ?? hit.title ?? hit.content.slice(0, 64);
    if (byDocument.has(id)) continue;
    byDocument.set(id, {
      id,
      kind: spaceSourceKindForDocument(
        hit.metadata?.entity ?? hit.sourceType,
        hit.metadata?.source,
      ),
      title: (hit.title ?? "").trim() || "Untitled",
      snippet: shortenSnippet(hit.content, SNIPPET_CHARS),
      url: null,
      updatedAt: isoOrNull(hit.updatedAt),
      mentions: namesEntity(`${hit.title ?? ""} ${hit.content}`, entity),
    });
  }
  return { memories: [], documents: mentionsFirst([...byDocument.values()]) };
}

// The same list over the caller's Ultra Agent findings: documents only, from
// the one fixed collection in their own database, read with their own key.
async function ultraEntity(
  auth: HydraAuth,
  entity: string,
): Promise<GetMemoryEntityOutput> {
  let hits: HydraSearchHit[];
  try {
    hits = (
      await hydraQuery({
        query: entity,
        type: "knowledge",
        collection: ULTRA_AGENT_COLLECTION,
        maxResults: DOCUMENT_RESULTS,
        mode: "fast",
        auth,
      })
    ).hits;
  } catch (err) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: `Couldn't search for ${entity}: ${
        err instanceof Error ? err.message : "unknown error"
      }`,
    });
  }
  const byDocument = new Map<string, EntityDocumentHit>();
  for (const hit of hits) {
    const id = hit.sourceId ?? hit.title ?? hit.content.slice(0, 64);
    if (byDocument.has(id)) continue;
    byDocument.set(id, {
      id,
      kind: "knowledge",
      title: (hit.title ?? "").trim() || "Untitled",
      snippet: shortenSnippet(hit.content, SNIPPET_CHARS),
      url: null,
      updatedAt: isoOrNull(hit.updatedAt),
      mentions: namesEntity(`${hit.title ?? ""} ${hit.content}`, entity),
    });
  }
  return { memories: [], documents: mentionsFirst([...byDocument.values()]) };
}

// What the memory explorer's entity panel lists under "Mentioned in": the
// memories and documents HydraDB finds for the entity. Failures are reported,
// like the rest of the explorer.
export const getMemoryEntity = protectedProcedure
  .input(getMemoryEntityInput)
  .query(async ({ ctx, input }): Promise<GetMemoryEntityOutput> => {
    if (input.spaceId && input.ultra) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Pick a shared space or Ultra Agent, not both.",
      });
    }
    if (input.ultra) {
      const auth = await loadUltraAgentAuth(ctx.session.user.id);
      if (!auth) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Add your HydraDB API key in Settings to search your Ultra Agent findings.",
        });
      }
      return ultraEntity(auth, input.entity);
    }
    const membership = input.spaceId
      ? await requireSpaceMember(ctx.session.user.id, input.spaceId)
      : null;
    if (membership) {
      if (!isHydraConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Shared spaces have no graph here.",
        });
      }
      return spaceEntity(spaceCollection(membership), input.entity);
    }
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) return { memories: [], documents: [] };
    if (!isHydraConfigured()) {
      return builtInNode({
        instanceId: instance.id,
        node: input.node ?? "",
        label: input.entity,
      });
    }

    const collection = hydraCollectionFor(instance.id);
    let memoryHits: HydraSearchHit[];
    let documentHits: HydraSearchHit[];
    try {
      [memoryHits, documentHits] = await Promise.all([
        hydraQuery({
          query: input.entity,
          type: "memory",
          collection,
          maxResults: MEMORY_RESULTS,
          mode: "fast",
        }).then((r) => r.hits),
        hydraQuery({
          query: input.entity,
          type: "knowledge",
          collection,
          maxResults: DOCUMENT_RESULTS,
          mode: "fast",
        }).then((r) => r.hits),
      ]);
    } catch (err) {
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `Couldn't search memory for ${input.entity}: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }

    const known = new Set(
      (await listInstanceBuckets(instance.id)).map((b) => b.slug),
    );
    const seenMemories = new Set<string>();
    const memories: EntityMemoryHit[] = [];
    for (const hit of memoryHits) {
      const key = hit.sourceId ?? hit.content;
      if (seenMemories.has(key)) continue;
      seenMemories.add(key);
      memories.push({
        id: hit.sourceId ?? null,
        content: hit.content.trim(),
        bucket: effectiveBucket(hit.bucket, known),
        updatedAt: isoOrNull(hit.updatedAt),
        mentions: namesEntity(hit.content, input.entity),
      });
    }

    const recordIds = documentHits.flatMap(
      (h) => assistantRecordId(h.sourceId) ?? [],
    );
    const records =
      recordIds.length === 0
        ? []
        : await db.assistantSourceRecord.findMany({
            where: { instanceId: instance.id, hydraId: { in: recordIds } },
            select: {
              hydraId: true,
              title: true,
              url: true,
              occurredAt: true,
              source: { select: { kind: true } },
            },
          });
    const recordById = new Map(records.map((r) => [r.hydraId, r]));

    // HydraDB returns chunks; keep each document once, at its best chunk.
    const byDocument = new Map<string, EntityDocumentHit>();
    for (const hit of documentHits) {
      const id = hit.sourceId ?? hit.title ?? hit.content.slice(0, 64);
      if (byDocument.has(id)) continue;
      const recordId = assistantRecordId(hit.sourceId);
      const record = recordId ? recordById.get(recordId) : undefined;
      byDocument.set(id, {
        id,
        kind: record
          ? sourceKindForAssistantKind(record.source.kind)
          : (sourceKindForDocumentType(hit.sourceType) ??
            sourceKindForId(hit.sourceId) ??
            "knowledge"),
        title: (record?.title ?? hit.title ?? "").trim() || "Untitled",
        snippet: shortenSnippet(hit.content, SNIPPET_CHARS),
        url: record?.url ?? null,
        updatedAt: record?.occurredAt
          ? moment.utc(record.occurredAt).toISOString()
          : isoOrNull(hit.updatedAt),
        mentions: namesEntity(
          `${hit.title ?? ""} ${hit.content}`,
          input.entity,
        ),
      });
    }

    return {
      memories: mentionsFirst(memories),
      documents: mentionsFirst([...byDocument.values()]),
    };
  });

// HydraDB sends RFC 3339 on some endpoints and epoch seconds on others.
function isoOrNull(value: string | undefined): string | null {
  if (!value) return null;
  const asNumber = Number(value);
  const m = Number.isFinite(asNumber)
    ? moment.unix(asNumber)
    : moment.utc(value, moment.ISO_8601);
  return m.isValid() ? m.toISOString() : null;
}
