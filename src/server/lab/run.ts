import "server-only";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraQueryDetailed,
  type HydraCorpus,
  type HydraDetailedResult,
} from "~/server/clients/hydradb";
import { companyMembershipFor } from "~/server/office/spaces/company";
import { spaceCollection } from "~/server/office/spaces/access";
import { compareResults, type ComparisonMetrics } from "./compare";
import { LAB_QUERY_MAX } from "./limits";

export type LabScope = "personal" | "company";
export type LabSurface = "manual" | "chat_recall" | "company_recall";

const PASSAGES = 8;

// Whose data a comparison reads: the user's own collection, or the company
// brain's for someone who is in it. Null when they are not.
export async function labCollection(params: {
  instanceId: string;
  userId: string;
  scope: LabScope;
}): Promise<string | null> {
  if (params.scope === "personal") return hydraCollectionFor(params.instanceId);
  const membership = await companyMembershipFor(params.userId);
  return membership ? spaceCollection(membership) : null;
}

export interface LabRun {
  graph: HydraDetailedResult;
  vector: HydraDetailedResult;
  metrics: ComparisonMetrics;
}

// The same question, both ways, at the same moment.
export async function runComparison(params: {
  collection: string;
  query: string;
  corpus: HydraCorpus;
}): Promise<LabRun> {
  const [graph, vector] = await Promise.all([
    hydraQueryDetailed({
      retrieval: "graph",
      collection: params.collection,
      query: params.query,
      type: params.corpus,
      maxResults: PASSAGES,
    }),
    hydraQueryDetailed({
      retrieval: "vector",
      collection: params.collection,
      query: params.query,
      type: params.corpus,
      maxResults: PASSAGES,
    }),
  ]);
  return { graph, vector, metrics: compareResults(graph, vector) };
}

export async function recordComparison(params: {
  instanceId: string;
  userId: string;
  scope: LabScope;
  surface: LabSurface;
  corpus: HydraCorpus;
  query: string;
  metrics: ComparisonMetrics;
}): Promise<{ id: string; createdAt: Date }> {
  return db.labComparison.create({
    data: {
      instanceId: params.instanceId,
      userId: params.userId,
      scope: params.scope,
      surface: params.surface,
      corpus: params.corpus,
      query: params.query.replace(/\s+/g, " ").trim().slice(0, LAB_QUERY_MAX),
      ...params.metrics,
    },
    select: { id: true, createdAt: true },
  });
}
