import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraRelationDetails,
  isHydraConfigured,
  type HydraRelationDetail,
} from "~/server/clients/hydradb";
import {
  getHydraGraphInput,
  type GetHydraGraphOutput,
  type MemorySourceKind,
} from "./getHydraGraph.schema";
import { buildMemoryGraph, type GraphEvidence } from "./memory-graph-build";
import {
  assistantRecordId,
  knowledgeSourceId,
  lookupAssistantRecordKinds,
  lookupKnowledgeSourceKinds,
  sourceKindForId,
  sourceKindForProvider,
  spaceSourceKindForId,
  unknownChunkShapes,
} from "./memory-graph-sources";
import {
  requireSpaceMember,
  spaceCollection,
} from "~/server/office/spaces/access";

// A few thousand relation groups is a large response: measured at about 15 s
// for 200 groups and 21 s for 1,000, so 4,000 lands near 45 s. Give HydraDB
// that long (the tRPC route allows 120 s) before calling the layer down; at
// 30 s the full graph never loaded.
const RELATIONS_TIMEOUT_MS = 75_000;

const EMPTY = {
  nodes: [],
  edges: [],
  totals: { entities: 0, relations: 0, evidence: 0 },
  types: [],
  sources: [],
  truncated: false,
};

// A shared space's graph. The collection comes from the membership the
// caller just proved, never from the request. Spaces hold app knowledge only,
// so there is no memory corpus and none of the caller's own source lookups.
async function spaceGraph(
  collection: string,
  limit: number,
): Promise<GetHydraGraphOutput> {
  let relations: HydraRelationDetail[];
  let truncated: boolean;
  try {
    const result = await hydraRelationDetails({
      collection,
      type: "knowledge",
      limit,
      timeoutMs: RELATIONS_TIMEOUT_MS,
    });
    relations = result.relations;
    truncated = result.truncated;
  } catch (err) {
    return {
      status: "error",
      message:
        err instanceof Error
          ? err.message
          : "HydraDB did not answer. Check the API key and database name.",
      ...EMPTY,
    };
  }
  const evidence: GraphEvidence[] = relations.map((relation) => ({
    relation,
    kind: spaceSourceKindForId(relation.chunkId),
  }));
  return { status: "ok", ...buildMemoryGraph(evidence), truncated };
}

// Unlike the agent-facing hydra helpers (which swallow every failure so a
// HydraDB outage can't break a chat turn), this one REPORTS failure. The whole
// point of the explorer is to show whether the context layer is working.
export const getHydraGraph = protectedProcedure
  .input(getHydraGraphInput)
  .query(async ({ ctx, input }): Promise<GetHydraGraphOutput> => {
    if (input.spaceId) {
      // Membership first, on every call: a non-member gets NOT_FOUND before
      // anything else is said about the space.
      const membership = await requireSpaceMember(
        ctx.session.user.id,
        input.spaceId,
      );
      if (!isHydraConfigured()) {
        return { status: "disabled", ...EMPTY };
      }
      return spaceGraph(spaceCollection(membership), input.limit);
    }

    if (!isHydraConfigured()) {
      return { status: "disabled", ...EMPTY };
    }

    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      return { status: "ok", ...EMPTY };
    }

    // Memories and ingested knowledge share the instance's collection but are
    // separate corpora in HydraDB - draw both as one graph. Either call
    // failing is reported: a half-drawn graph would hide a broken layer.
    let memory: HydraRelationDetail[];
    let knowledge: HydraRelationDetail[];
    let truncated: boolean;
    try {
      const collection = hydraCollectionFor(instance.id);
      const [m, k] = await Promise.all([
        hydraRelationDetails({
          collection,
          type: "memory",
          limit: input.limit,
          timeoutMs: RELATIONS_TIMEOUT_MS,
        }),
        hydraRelationDetails({
          collection,
          type: "knowledge",
          limit: input.limit,
          timeoutMs: RELATIONS_TIMEOUT_MS,
        }),
      ]);
      memory = m.relations;
      knowledge = k.relations;
      truncated = m.truncated || k.truncated;
    } catch (err) {
      return {
        status: "error",
        message:
          err instanceof Error
            ? err.message
            : "HydraDB did not answer. Check the API key and database name.",
        ...EMPTY,
      };
    }

    // A failed lookup only costs the finer source split; the graph still
    // draws, with those relations under "Other knowledge" / "Files & links".
    const lookup = (
      what: string,
      run: Promise<Map<string, MemorySourceKind>>,
    ): Promise<Map<string, MemorySourceKind>> =>
      run.catch((err: Error) => {
        console.error(
          `[memory-graph] ${what} lookup failed for ${instance.id}:`,
          err.message,
        );
        return new Map<string, MemorySourceKind>();
      });
    const [appKinds, knowledgeKinds] = await Promise.all([
      lookup(
        "source record",
        lookupAssistantRecordKinds(
          instance.id,
          knowledge.flatMap((r) => assistantRecordId(r.chunkId) ?? []),
        ),
      ),
      lookup(
        "knowledge source",
        lookupKnowledgeSourceKinds(
          instance.id,
          knowledge.flatMap((r) => knowledgeSourceId(r.chunkId) ?? []),
        ),
      ),
    ]);

    const knowledgeKind = (r: HydraRelationDetail): MemorySourceKind => {
      const recordId = assistantRecordId(r.chunkId);
      if (recordId) return appKinds.get(recordId) ?? "knowledge";
      const sourceId = knowledgeSourceId(r.chunkId);
      if (sourceId) return knowledgeKinds.get(sourceId) ?? "file";
      return (
        sourceKindForId(r.chunkId) ??
        sourceKindForProvider(r.provider) ??
        "knowledge"
      );
    };

    const evidence: GraphEvidence[] = [
      ...memory.map((relation) => ({ relation, kind: "memory" as const })),
      ...knowledge.map((relation) => ({
        relation,
        kind: knowledgeKind(relation),
      })),
    ];

    const unplaced = unknownChunkShapes(
      evidence.flatMap((e) =>
        e.kind === "knowledge" ? [e.relation.chunkId] : [],
      ),
    );
    if (unplaced) {
      console.warn(`[memory-graph] ${instance.id}: ${unplaced}`);
    }

    return { status: "ok", ...buildMemoryGraph(evidence), truncated };
  });
