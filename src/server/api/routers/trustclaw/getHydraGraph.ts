import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraRelationDetails,
  isHydraConfigured,
  type HydraAuth,
  type HydraRelationDetail,
} from "~/server/clients/hydradb";
import { ULTRA_AGENT_COLLECTION } from "~/server/ultra-agent/collections";
import { loadUltraAgentAuth } from "~/server/ultra-agent/credentials";
import {
  loadUltraRunMetadata,
  type UltraRunMetadata,
} from "~/server/ultra-agent/run-metadata";
import {
  getHydraGraphInput,
  type GetHydraGraphOutput,
  type MemorySourceKind,
} from "./getHydraGraph.schema";
import { builtInGraph } from "./memory-graph-load";
import {
  buildMemoryGraph,
  sortUltraRuns,
  type GraphEvidence,
} from "./memory-graph-build";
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
          : "Memory didn't answer. Try again in a moment.",
      ...EMPTY,
    };
  }
  const evidence: GraphEvidence[] = relations.map((relation) => ({
    relation,
    kind: spaceSourceKindForId(relation.chunkId),
  }));
  return { status: "ok", ...buildMemoryGraph(evidence), truncated };
}

// The caller's Ultra Agent findings: one fixed collection in the database
// their own key points to, read with that key. Findings are app knowledge, so
// there is no memory corpus. What each run was about comes from the ops
// collection; if that read fails the runs are still listed, without topics.
async function ultraGraph(
  auth: HydraAuth,
  limit: number,
): Promise<GetHydraGraphOutput> {
  let relations: HydraRelationDetail[];
  let truncated: boolean;
  let metadata: Map<string, UltraRunMetadata>;
  try {
    const [result, runs] = await Promise.all([
      hydraRelationDetails({
        collection: ULTRA_AGENT_COLLECTION,
        type: "knowledge",
        limit,
        timeoutMs: RELATIONS_TIMEOUT_MS,
        auth,
      }),
      loadUltraRunMetadata(auth).catch((err: Error) => {
        console.error(
          "[memory-graph] Ultra Agent run list failed:",
          err.message,
        );
        return new Map<string, UltraRunMetadata>();
      }),
    ]);
    relations = result.relations;
    truncated = result.truncated;
    metadata = runs;
  } catch (err) {
    return {
      status: "error",
      message:
        err instanceof Error
          ? err.message
          : "HydraDB did not answer. Check your API key and database name.",
      ...EMPTY,
      runs: [],
    };
  }
  const evidence: GraphEvidence[] = relations.map((relation) => ({
    relation,
    kind: "knowledge",
  }));
  const graph = buildMemoryGraph(evidence, { ultra: true });
  return {
    status: "ok",
    ...graph,
    runs: sortUltraRuns(
      (graph.runs ?? []).map((run) => ({ ...run, ...metadata.get(run.id) })),
    ),
    truncated,
  };
}

// Unlike the agent-facing hydra helpers (which swallow every failure so a
// HydraDB outage can't break a chat turn), this one REPORTS failure. The whole
// point of the explorer is to show whether the context layer is working.
export const getHydraGraph = protectedProcedure
  .input(getHydraGraphInput)
  .query(async ({ ctx, input }): Promise<GetHydraGraphOutput> => {
    if (input.spaceId && input.ultra) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Pick a shared space or Ultra Agent, not both.",
      });
    }

    if (input.ultra) {
      // The app's own HydraDB setup doesn't matter here: this reads the
      // caller's database with the caller's key.
      const auth = await loadUltraAgentAuth(ctx.session.user.id);
      if (!auth) return { status: "no_key", ...EMPTY, runs: [] };
      return ultraGraph(auth, input.limit);
    }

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

    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, activeMemoryBucket: true },
    });
    if (!instance) {
      return { status: "ok", ...EMPTY };
    }
    if (!isHydraConfigured()) return builtInGraph(instance);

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
            : "Memory didn't answer. Try again in a moment.",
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
