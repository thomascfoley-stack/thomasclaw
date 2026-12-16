// HydraDB client: the graph-backed context layer the agent can read and write
// alongside its own pgvector memory (memory-save / memory-search).
//
// HydraDB is NOT a Postgres replacement here - it speaks its own HTTP API
// (Bearer auth, `API-Version: 2`). Neon stays the system of record; this is a
// second datastore the agent reaches through tools.
//
// Configuration: HYDRADB_API_KEY + HYDRADB_DATABASE (both required for the
// tools to exist), HYDRADB_COLLECTION and HYDRADB_BASE_URL optional.
//
// Every response is validated with Zod before use - the same rule the repo
// applies to $queryRaw. Never trust the wire shape via a TS generic alone.
import { z } from "zod";
import { env } from "~/env";

const DEFAULT_BASE_URL = "https://api.hydradb.com";
const REQUEST_TIMEOUT_MS = 15_000;
export const HYDRA_MAX_RESULTS = 50;
export const HYDRA_MAX_RELATIONS = 10_000;

export type HydraCorpus = "knowledge" | "memory" | "all";

export function isHydraConfigured(): boolean {
  return Boolean(env.HYDRADB_API_KEY && env.HYDRADB_DATABASE);
}

// Memories are partitioned per instance (HydraDB's "collection = user_id"
// pattern) so one user's recall can never surface another's. An optional
// HYDRADB_COLLECTION prefixes the name, e.g. to keep prod and staging apart
// inside one database.
export function hydraCollectionFor(instanceId: string): string {
  const prefix = env.HYDRADB_COLLECTION ? `${env.HYDRADB_COLLECTION}_` : "";
  return `${prefix}${instanceId}`;
}

// Skills live in their own collection, never the memory one: a skill's
// "when to use" text would otherwise surface as a recalled memory on every
// turn and pollute what the agent thinks it knows about the user.
export function hydraSkillCollectionFor(instanceId: string): string {
  return `${hydraCollectionFor(instanceId)}_skills`;
}

// Competitor Deal Radar is the team's dataset, not one user's memory, so it
// lives in one shared collection every Radar user's agent can search
// (docs/competitor-radar.md 10). The same HYDRADB_COLLECTION prefix keeps
// prod and staging apart.
export function hydraRadarCollection(): string {
  const prefix = env.HYDRADB_COLLECTION ? `${env.HYDRADB_COLLECTION}_` : "";
  return `${prefix}radar`;
}

// --- Wire schemas ---------------------------------------------------------

const envelopeError = z
  .object({ code: z.string().optional(), message: z.string().optional() })
  .nullable()
  .optional();

// The free-form tags we write on memory items. `bucket` routes recall; the
// rest is the provenance the Assistant records (who authorized a memory,
// from which surface, when). Unknown keys are stripped on read.
const hydraMemoryMetadata = z.object({
  bucket: z.string().optional(),
  origin: z.string().optional(),
  source: z.string().optional(),
  authorized_by: z.string().optional(),
  authorized_at: z.string().optional(),
  corrected_at: z.string().optional(),
});
export type HydraMemoryMetadata = z.infer<typeof hydraMemoryMetadata>;

// A provenance tag on a search hit: a string, or absent. A value HydraDB
// returns in another shape is dropped rather than failing the whole query.
const chunkTag = z.string().optional().catch(undefined);

// What a search hit's tags are read as: the memory tags, plus the provenance
// a shared space document is written with (spaceMetadata in
// office/spaces/documents.ts), which labels the hit with who shared it.
// Read-only: the write side stays HydraMemoryMetadata. Other keys are
// stripped on read.
const hydraChunkMetadata = hydraMemoryMetadata.extend({
  entity: chunkTag,
  owner: chunkTag,
  ownerName: chunkTag,
  bot: chunkTag,
  via: chunkTag,
  // What hydraDocumentMetadata adds to a text document, which can't carry
  // its type, title, time or url as keys of its own.
  doc_type: chunkTag,
  title: chunkTag,
  timestamp: chunkTag,
  url: chunkTag,
});
export type HydraChunkMetadata = z.infer<typeof hydraChunkMetadata>;

const hydraChunk = z.object({
  chunk_uuid: z.string().optional(),
  id: z.string().optional(),
  chunk_content: z.string().default(""),
  source_type: z.string().optional(),
  source_title: z.string().optional(),
  source_last_updated_time: z.string().optional(),
  relevancy_score: z.number().optional(),
  additional_metadata: hydraChunkMetadata.nullable().optional(),
});

const hydraSource = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  type: z.string().optional(),
  url: z.string().optional(),
  timestamp: z.string().optional(),
});

const queryEnvelope = z.object({
  data: z
    .object({
      chunks: z.array(hydraChunk).default([]),
      sources: z.array(hydraSource).default([]),
    })
    .nullable()
    .optional(),
  error: envelopeError,
  meta: z.object({ request_id: z.string().optional() }).partial().optional(),
});

const hydraEntity = z.object({
  entity_id: z.string().optional(),
  name: z.string().default(""),
  type: z.string().nullable().optional(),
  // The connector the evidence came from; "" when it didn't come from one.
  provider: z.string().nullable().optional(),
});

const hydraRelationEvidence = z.object({
  canonical_predicate: z.string().optional(),
  raw_predicate: z.string().optional(),
  context: z.string().optional(),
  confidence: z.number().optional(),
  timestamp: z.string().optional(),
  synthesized: z.boolean().optional(),
  // The chunk the relation was extracted from.
  chunk_id: z.string().nullable().optional(),
});

const hydraTriplet = z.object({
  source: hydraEntity,
  target: hydraEntity,
  relations: z.array(hydraRelationEvidence).default([]),
  chunk_id: z.string().nullable().optional(),
});

const relationsEnvelope = z.object({
  data: z
    .object({
      relations: z.array(hydraTriplet).default([]),
      is_truncated: z.boolean().optional(),
      next_cursor: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  error: envelopeError,
});

const ingestEnvelope = z.object({
  data: z
    .object({
      results: z
        .array(
          z.object({
            id: z.string().nullable().optional(),
            status: z.string().nullable().optional(),
            error: z.string().nullable().optional(),
            error_code: z.string().nullable().optional(),
          }),
        )
        .default([]),
    })
    .nullable()
    .optional(),
  error: envelopeError,
});

// --- Public result shapes (what the tools return to the model) ------------

export interface HydraSearchHit {
  content: string;
  title?: string;
  sourceId?: string;
  sourceType?: string;
  relevance?: number;
  updatedAt?: string;
  // The memory bucket we tagged it with; absent on untagged items.
  bucket?: string;
  // Every tag we know on the item (bucket included); absent when none.
  metadata?: HydraChunkMetadata;
}

export interface HydraRelation {
  subject: string;
  predicate: string;
  object: string;
  context?: string;
  confidence?: number;
  timestamp?: string;
}

// A relation with what the memory explorer needs on top: the entity kinds,
// the chunk it was read from and whether HydraDB derived it. Kept apart from
// HydraRelation, which the hydra_relations tool hands to the model as is.
export interface HydraRelationDetail extends HydraRelation {
  // Entity kinds as HydraDB extracted them (e.g. "person", "organization").
  subjectType?: string;
  objectType?: string;
  // The chunk the evidence came from (falls back to the triplet's chunk).
  chunkId?: string;
  // Derived by HydraDB (present_in, same_thread, ...), not read from text.
  synthesized?: boolean;
  // Connector provider of either entity, when HydraDB names one.
  provider?: string;
}

// --- Transport ------------------------------------------------------------

export class HydraError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "HydraError";
  }
}

// A person's own HydraDB key and database (Settings → HydraDB key). Passed
// to the few calls that work on their own data; everything else runs on the
// app's env key. Never logged, never sent to the browser.
export interface HydraAuth {
  apiKey: string;
  database: string;
}

// What a call that can run on either takes beside its own parameters.
export interface HydraCallOptions {
  // The caller's own key and database instead of the app's.
  auth?: HydraAuth;
  timeoutMs?: number;
}

function requireConfig(auth?: HydraAuth): {
  apiKey: string;
  database: string;
  baseUrl: string;
} {
  const apiKey = auth ? auth.apiKey : env.HYDRADB_API_KEY;
  const database = auth ? auth.database : env.HYDRADB_DATABASE;
  if (!apiKey || !database) {
    throw new HydraError(
      auth
        ? "Your HydraDB API key or database is missing"
        : "Memory isn't set up on this site yet.",
    );
  }
  const baseUrl = (env.HYDRADB_BASE_URL ?? DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  return { apiKey, database, baseUrl };
}

async function hydraFetch<T>(
  path: string,
  // Input type is `unknown` so T is inferred from the schema's OUTPUT - with
  // `.default()` fields the input and output shapes differ, and inferring from
  // both made every defaulted field optional at the call sites.
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  init: RequestInit & {
    query?: Record<string, string | undefined>;
    timeoutMs?: number;
    auth?: HydraAuth;
  },
): Promise<T> {
  const { auth, ...request } = init;
  const { apiKey, baseUrl } = requireConfig(auth);
  const url = new URL(baseUrl + path);
  for (const [k, v] of Object.entries(init.query ?? {})) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("API-Version", "2");
  headers.set("Accept", "application/json");

  const res = await fetch(url, {
    ...request,
    headers,
    signal: AbortSignal.timeout(init.timeoutMs ?? REQUEST_TIMEOUT_MS),
  });

  const text = await res.text();
  const body: JsonValue = text ? parseJson(text) : null;

  if (!res.ok) {
    const err = z.object({ error: envelopeError }).safeParse(body);
    const apiMessage = err.success ? err.data.error?.message : undefined;
    const message =
      apiMessage && apiMessage.length > 0
        ? apiMessage
        : `The memory service returned an error (${res.status}, ${init.method ?? "GET"} ${path})`;
    const code = err.success ? err.data.error?.code : undefined;
    // An answer can repeat the key it refuses; the message ends up in logs and
    // on screens.
    throw new HydraError(message.replaceAll(apiKey, "…"), res.status, code);
  }
  return schema.parse(body);
}

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

function parseJson(text: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return null;
  }
}

// --- Operations -----------------------------------------------------------

export async function hydraQuery(
  params: {
    query: string;
    type?: HydraCorpus;
    maxResults?: number;
    collection?: string;
    // "fast" for per-turn recall; omit for HydraDB's default (reranking +
    // deeper graph traversal) on explicit tool calls.
    mode?: "fast" | "thinking";
    // Exact-match filter on our own free-form tags, e.g. { bucket: "sales" }.
    additionalMetadataFilter?: Record<string, string>;
  } & HydraCallOptions,
): Promise<{ hits: HydraSearchHit[] }> {
  const { database } = requireConfig(params.auth);
  const maxResults = Math.min(
    Math.max(1, params.maxResults ?? 10),
    HYDRA_MAX_RESULTS,
  );

  const parsed = await hydraFetch("/query", queryEnvelope, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    auth: params.auth,
    timeoutMs: params.timeoutMs,
    body: JSON.stringify({
      database,
      collection:
        params.collection ?? (params.auth ? undefined : env.HYDRADB_COLLECTION),
      query: params.query.slice(0, 8000),
      type: params.type ?? "all",
      query_by: "hybrid",
      max_results: maxResults,
      graph_context: true,
      // App-aware retrieval for connected-app records (messages, threads,
      // linked sources). It still searches every knowledge document, so the
      // text documents the app writes itself come back either way.
      ...(params.type === "memory" ? {} : { query_apps: true }),
      ...(params.mode ? { mode: params.mode } : {}),
      ...(params.additionalMetadataFilter
        ? {
            metadata_filters: {
              additional_metadata: params.additionalMetadataFilter,
            },
          }
        : {}),
    }),
  });

  const data = parsed.data ?? { chunks: [], sources: [] };
  const titleById = new Map<string, string>();
  for (const s of data.sources) {
    if (s.id && s.title) titleById.set(s.id, s.title);
  }

  const hits: HydraSearchHit[] = data.chunks
    .filter((c) => c.chunk_content.trim().length > 0)
    .map((c) => ({
      content: stripHydraDocumentHeader(c.chunk_content),
      // A text document's own title and type are in its tags: HydraDB only
      // knows its file name and that it is a file.
      title:
        c.additional_metadata?.title ??
        hitTitle(
          c.source_title ?? (c.id ? titleById.get(c.id) : undefined),
          c.additional_metadata?.doc_type,
        ),
      sourceId: c.id,
      sourceType: c.additional_metadata?.doc_type ?? c.source_type,
      relevance:
        c.relevancy_score === undefined
          ? undefined
          : Math.round(c.relevancy_score * 100) / 100,
      updatedAt: c.source_last_updated_time,
      bucket: c.additional_metadata?.bucket,
      ...(c.additional_metadata ? { metadata: c.additional_metadata } : {}),
    }));

  return { hits };
}

// --- The same query, with or without the graph ----------------------------
//
// The Lab compares HydraDB's graph retrieval with what plain vector search
// over the same data returns. "graph" is the full pipeline (hybrid, graph
// context, relation expansion); "vector" is HydraDB's own similarity-only
// path: alpha 1, no graph context, no relation expansion, one pass.

const hydraPathEntity = z.object({
  name: z.string().default(""),
  type: z.string().nullable().optional(),
  entity_id: z.string().nullable().optional(),
});

const hydraPathTriplet = z.object({
  source: hydraPathEntity,
  target: hydraPathEntity,
  relation: z
    .object({
      canonical_predicate: z.string().nullable().optional(),
      raw_predicate: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const hydraGraphGroup = z.object({
  triplets: z.array(hydraPathTriplet).default([]),
  source_chunk_ids: z.array(z.string()).nullable().optional(),
});

const detailedQueryEnvelope = z.object({
  data: z
    .object({
      chunks: z.array(hydraChunk).default([]),
      sources: z.array(hydraSource).default([]),
      graph_context: z
        .object({
          query_paths: z.array(hydraGraphGroup).default([]),
          chunk_relations: z.array(hydraGraphGroup).default([]),
        })
        .nullable()
        .optional(),
      additional_context: z
        .record(z.string(), z.object({}).passthrough())
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  error: envelopeError,
  meta: z
    .object({ latency_ms: z.number().nullable().optional() })
    .partial()
    .optional(),
});

export type HydraRetrieval = "graph" | "vector";

export interface HydraPathStep {
  from: string;
  predicate: string;
  to: string;
}

export interface HydraDetailedHit extends HydraSearchHit {
  // Stable per passage, so two result sets can be compared.
  chunkId: string;
}

export interface HydraDetailedResult {
  hits: HydraDetailedHit[];
  // Chains of entities the query was followed along; empty for "vector".
  paths: HydraPathStep[][];
  // Relations HydraDB attached to the passages it returned.
  relationCount: number;
  // Every entity named in a path or a passage's relations.
  entities: string[];
  // Passages pulled in through relations, beyond the ranked ones.
  extraPassages: number;
  // HydraDB's own time when it reports one, else the round trip.
  latencyMs: number;
}

function pathSteps(
  triplets: Array<z.infer<typeof hydraPathTriplet>>,
): HydraPathStep[] {
  return triplets.map((t) => ({
    from: entityLabel({ name: t.source.name }),
    predicate:
      t.relation?.canonical_predicate ??
      t.relation?.raw_predicate ??
      "related to",
    to: entityLabel({ name: t.target.name }),
  }));
}

export async function hydraQueryDetailed(params: {
  query: string;
  retrieval: HydraRetrieval;
  type?: HydraCorpus;
  maxResults?: number;
  collection: string;
}): Promise<HydraDetailedResult> {
  const { database } = requireConfig();
  const graph = params.retrieval === "graph";
  const started = Date.now();
  const parsed = await hydraFetch("/query", detailedQueryEnvelope, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      database,
      collection: params.collection,
      query: params.query.slice(0, 8000),
      type: params.type ?? "all",
      query_by: "hybrid",
      max_results: Math.min(
        Math.max(1, params.maxResults ?? 8),
        HYDRA_MAX_RESULTS,
      ),
      ...(params.type === "memory" ? {} : { query_apps: true }),
      ...(graph
        ? { mode: "thinking", graph_context: true }
        : {
            mode: "fast",
            alpha: 1,
            graph_context: false,
            query_forceful_relations: false,
          }),
    }),
  });
  const elapsed = Date.now() - started;
  const data = parsed.data ?? { chunks: [], sources: [] };
  const titleById = new Map<string, string>();
  for (const s of data.sources) {
    if (s.id && s.title) titleById.set(s.id, s.title);
  }
  const hits: HydraDetailedHit[] = data.chunks
    .filter((c) => c.chunk_content.trim().length > 0)
    .map((c, index) => ({
      chunkId: c.chunk_uuid ?? `${c.id ?? "chunk"}#${index}`,
      content: stripHydraDocumentHeader(c.chunk_content),
      title:
        c.additional_metadata?.title ??
        hitTitle(
          c.source_title ?? (c.id ? titleById.get(c.id) : undefined),
          c.additional_metadata?.doc_type,
        ),
      sourceId: c.id,
      sourceType: c.additional_metadata?.doc_type ?? c.source_type,
      relevance:
        c.relevancy_score === undefined
          ? undefined
          : Math.round(c.relevancy_score * 100) / 100,
    }));

  const context = graph ? data.graph_context : null;
  const paths = (context?.query_paths ?? [])
    .map((group) => pathSteps(group.triplets))
    .filter((steps) => steps.length > 0);
  const relations = (context?.chunk_relations ?? []).flatMap((group) =>
    pathSteps(group.triplets),
  );
  const entities = new Set<string>();
  for (const step of [...paths.flat(), ...relations]) {
    entities.add(step.from);
    entities.add(step.to);
  }
  return {
    hits,
    paths,
    relationCount: relations.length,
    entities: [...entities],
    extraPassages: graph
      ? Object.keys(data.additional_context ?? {}).length
      : 0,
    latencyMs: Math.round(parsed.meta?.latency_ms ?? elapsed),
  };
}

function hitTitle(
  title: string | undefined,
  docType: string | undefined,
): string | undefined {
  if (!title || !docType) return title;
  return title.replace(/\.txt$/i, "");
}

function entityLabel(e: { name: string; entity_id?: string }): string {
  if (e.name.length > 0) return e.name;
  if (e.entity_id && e.entity_id.length > 0) return e.entity_id;
  return "?";
}

interface RelationsParams {
  sourceId?: string;
  type?: Exclude<HydraCorpus, "all">;
  limit?: number;
  collection?: string;
  timeoutMs?: number;
  // The caller's own key and database instead of the app's.
  auth?: HydraAuth;
}

async function fetchRelationTriplets(params: RelationsParams) {
  const { database } = requireConfig(params.auth);
  const limit = Math.min(Math.max(1, params.limit ?? 50), HYDRA_MAX_RELATIONS);

  const parsed = await hydraFetch("/context/relations", relationsEnvelope, {
    method: "GET",
    query: {
      database,
      collection:
        params.collection ?? (params.auth ? undefined : env.HYDRADB_COLLECTION),
      id: params.sourceId,
      type: params.type,
      limit: String(limit),
    },
    timeoutMs: params.timeoutMs,
    auth: params.auth,
  });

  return parsed.data ?? { relations: [], is_truncated: false };
}

function nonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed;
}

export async function hydraRelationDetails(
  params: RelationsParams,
): Promise<{ relations: HydraRelationDetail[]; truncated: boolean }> {
  const data = await fetchRelationTriplets(params);

  const relations: HydraRelationDetail[] = [];
  for (const t of data.relations) {
    const base = {
      subject: entityLabel(t.source),
      object: entityLabel(t.target),
      subjectType: nonEmpty(t.source.type),
      objectType: nonEmpty(t.target.type),
      provider: nonEmpty(t.source.provider) ?? nonEmpty(t.target.provider),
    };
    if (t.relations.length === 0) {
      relations.push({
        ...base,
        predicate: "related_to",
        chunkId: nonEmpty(t.chunk_id),
      });
      continue;
    }
    for (const r of t.relations) {
      relations.push({
        ...base,
        predicate: r.canonical_predicate ?? r.raw_predicate ?? "related_to",
        context: r.context,
        confidence:
          r.confidence === undefined
            ? undefined
            : Math.round(r.confidence * 100) / 100,
        timestamp: r.timestamp,
        chunkId: nonEmpty(r.chunk_id) ?? nonEmpty(t.chunk_id),
        synthesized: r.synthesized,
      });
    }
  }

  return { relations, truncated: Boolean(data.is_truncated) };
}

export async function hydraRelations(
  params: RelationsParams,
): Promise<{ relations: HydraRelation[]; truncated: boolean }> {
  const data = await fetchRelationTriplets(params);

  const relations: HydraRelation[] = [];
  for (const t of data.relations) {
    const subject = entityLabel(t.source);
    const object = entityLabel(t.target);
    if (t.relations.length === 0) {
      relations.push({ subject, predicate: "related_to", object });
      continue;
    }
    for (const r of t.relations) {
      relations.push({
        subject,
        predicate: r.canonical_predicate ?? r.raw_predicate ?? "related_to",
        object,
        context: r.context,
        confidence:
          r.confidence === undefined
            ? undefined
            : Math.round(r.confidence * 100) / 100,
        timestamp: r.timestamp,
      });
    }
  }

  return { relations, truncated: Boolean(data.is_truncated) };
}

export async function hydraIngestMemories(params: {
  texts: string[];
  collection?: string;
  // true: HydraDB extracts the durable fact from raw signal (summaries,
  // transcripts); false/undefined: store the text verbatim.
  infer?: boolean;
  // Applied to every item, e.g. { bucket: "general" }. HydraDB caps it at 1 KiB.
  additionalMetadata?: Record<string, string>;
}): Promise<{ saved: number; ids: string[]; errors: string[] }> {
  const { database } = requireConfig();
  const texts = params.texts.map((t) => t.trim()).filter(Boolean);
  if (texts.length === 0) return { saved: 0, ids: [], errors: [] };

  // The v2 ingest endpoint is multipart: type=memory, database, and a JSON
  // array of {text} memories (see the HydraDB quickstart).
  const form = new FormData();
  form.set("type", "memory");
  form.set("database", database);
  const collection = params.collection ?? env.HYDRADB_COLLECTION;
  if (collection) form.set("collection", collection);
  form.set(
    "memories",
    JSON.stringify(
      texts.map((text) => ({
        text,
        ...(params.infer === undefined ? {} : { infer: params.infer }),
        ...(params.additionalMetadata
          ? { additional_metadata: params.additionalMetadata }
          : {}),
      })),
    ),
  );

  const parsed = await hydraFetch("/context/ingest", ingestEnvelope, {
    method: "POST",
    body: form,
  });
  const results = parsed.data?.results ?? [];

  const ids = results.map((r) => r.id).filter((id): id is string => !!id);
  const errors = results
    .map((r) => r.error)
    .filter((e): e is string => typeof e === "string" && e.length > 0);

  return { saved: ids.length, ids, errors };
}

// --- Knowledge: documents and app sources ---------------------------------
//
// HydraDB is the knowledge layer: it parses and keeps the content, Neon only
// tracks it (KnowledgeSource). Every write passes a stable source id with
// upsert=true, so re-ingesting the same source replaces it in place.

// Uploads of a few MB need longer than the 15s query budget, but must still
// finish well inside the tRPC route's maxDuration so a timeout surfaces as an
// error instead of the function being killed mid-write.
const UPLOAD_TIMEOUT_MS = 45_000;

export type HydraIndexingStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed";

export interface HydraKnowledgeWriteResult {
  id: string;
  status: HydraIndexingStatus;
  error?: string;
}

function toIndexingStatus(
  value: string | null | undefined,
): HydraIndexingStatus {
  switch (value) {
    case "processing":
    case "completed":
    case "failed":
      return value;
    // Already searchable; only the graph is still being built.
    case "graph_creation":
      return "completed";
    // HydraDB's docs name both errored and failed as terminal failures.
    case "errored":
      return "failed";
    default:
      return "queued";
  }
}

type IngestEnvelope = z.infer<typeof ingestEnvelope>;

function knowledgeWriteResult(
  parsed: IngestEnvelope,
  id: string,
): HydraKnowledgeWriteResult {
  const item = parsed.data?.results[0];
  if (!item) {
    throw new HydraError(
      "The memory service accepted the request but returned no result",
    );
  }
  if (item.error) {
    return { id: item.id ?? id, status: "failed", error: item.error };
  }
  const status = toIndexingStatus(item.status);
  if (status === "failed") {
    return {
      id: item.id ?? id,
      status,
      error: item.error_code ?? "The memory service rejected the item",
    };
  }
  return { id: item.id ?? id, status };
}

export async function hydraIngestKnowledgeFile(params: {
  id: string;
  collection: string;
  file: Blob;
  fileName: string;
  // A few short tags (under HydraDB's 1 KiB cap), e.g. who shared the file.
  additionalMetadata?: Record<string, string>;
}): Promise<HydraKnowledgeWriteResult> {
  const { database } = requireConfig();
  const form = new FormData();
  form.set("type", "knowledge");
  form.set("database", database);
  form.set("collection", params.collection);
  form.set("upsert", "true");
  form.append("documents", params.file, params.fileName);
  // The only way to bind our stable id to an uploaded file.
  form.set(
    "document_metadata",
    JSON.stringify([
      params.additionalMetadata
        ? { id: params.id, additional_metadata: params.additionalMetadata }
        : { id: params.id },
    ]),
  );

  const parsed = await hydraFetch("/context/ingest", ingestEnvelope, {
    method: "POST",
    body: form,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
  return knowledgeWriteResult(parsed, params.id);
}

// --- Knowledge the app writes itself: plain text documents ----------------
//
// Chat turns, activity, agent exchanges and profiles, standups, office and
// space records, Radar rows, web links and text the agent ingested are not
// app data, so they go in as plain knowledge documents: the text uploaded as
// a text/plain .txt file with one positional document_metadata entry.
// HydraDB accepts only a few keys there (id, additional_metadata, ...) and
// derives the title from the file name, so the title rides in the file name,
// and the type, time and url go into additional_metadata (under its 1 KiB
// cap) and a short header at the top of the text.

export interface HydraTextDocument {
  id: string;
  title: string;
  // Our own category, e.g. "conversation_turn", "webpage", "gmail". Stored
  // as additional_metadata.doc_type and read back as a hit's sourceType.
  type: string;
  text: string;
  url?: string;
  timestamp: string;
  // HydraDB caps this at 1 KiB per item - keep it to a few short tags.
  additionalMetadata?: Record<string, string>;
}

export const HYDRA_ADDITIONAL_METADATA_MAX_BYTES = 1024;
const DOCUMENT_FILE_NAME_CHARS = 120;
const DOCUMENT_TITLE_TAG_CHARS = 160;

function jsonBytes(value: Record<string, string>): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

// The file name is the only way to give a document its title. Path
// separators, control characters and punctuation a multipart file name or a
// file system could trip on become spaces; an empty result falls back to the
// id.
export function hydraDocumentFileName(title: string, id: string): string {
  const clean = title
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} ._()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .slice(0, DOCUMENT_FILE_NAME_CHARS)
    .replace(/[. ]+$/, "");
  const fallback = id.replace(/[^A-Za-z0-9_-]+/g, "_");
  return `${clean || fallback || "document"}.txt`;
}

// The caller's tags as given, plus what a document can't carry as its own
// keys. Each of ours is added only while the whole stays under the cap, the
// most useful first; a caller's key of the same name wins.
export function hydraDocumentMetadata(
  doc: HydraTextDocument,
): Record<string, string> {
  let out: Record<string, string> = { ...doc.additionalMetadata };
  const extras: Array<[string, string | undefined]> = [
    ["doc_type", doc.type],
    ["timestamp", doc.timestamp],
    ["title", doc.title.slice(0, DOCUMENT_TITLE_TAG_CHARS)],
    ["url", doc.url],
  ];
  for (const [key, value] of extras) {
    if (!value || key in out) continue;
    const next = { ...out, [key]: value };
    if (jsonBytes(next) <= HYDRA_ADDITIONAL_METADATA_MAX_BYTES) out = next;
  }
  return out;
}

// The header keeps the full title, type, time and url readable in the text
// itself, whatever happened to the file name and the tags.
export function hydraDocumentText(doc: HydraTextDocument): string {
  const header = [
    `Title: ${doc.title.replace(/\s+/g, " ").trim()}`,
    `Type: ${doc.type}`,
    `Date: ${doc.timestamp}`,
    ...(doc.url ? [`URL: ${doc.url}`] : []),
  ].join("\n");
  return `${header}\n\n${doc.text}`;
}

// Readers get the text as it was written: the header is for HydraDB (and for
// whoever opens the stored file), and callers that parse a chunk's opening
// line (agent profiles) must not see it.
const DOCUMENT_HEADER =
  /^\s*Title: [^\n]*\nType: [^\n]*\nDate: [^\n]*\n(?:URL: [^\n]*\n)?\n?/;

export function stripHydraDocumentHeader(content: string): string {
  return content.replace(DOCUMENT_HEADER, "");
}

const COMMA_ID_ERROR = "Memory ids can't contain a comma";

async function ingestTextDocuments(
  collection: string,
  documents: HydraTextDocument[],
  { auth, timeoutMs = UPLOAD_TIMEOUT_MS }: HydraCallOptions = {},
): Promise<IngestEnvelope> {
  const { database } = requireConfig(auth);
  const form = new FormData();
  form.set("type", "knowledge");
  form.set("database", database);
  form.set("collection", collection);
  form.set("upsert", "true");
  for (const doc of documents) {
    form.append(
      "documents",
      new Blob([hydraDocumentText(doc)], { type: "text/plain" }),
      hydraDocumentFileName(doc.title, doc.id),
    );
  }
  // One entry per file, in the same order: that is what binds each id.
  form.set(
    "document_metadata",
    JSON.stringify(
      documents.map((doc) => ({
        id: doc.id,
        additional_metadata: hydraDocumentMetadata(doc),
      })),
    ),
  );
  return hydraFetch("/context/ingest", ingestEnvelope, {
    method: "POST",
    body: form,
    timeoutMs,
    auth,
  });
}

export async function hydraIngestTextDocument(params: {
  collection: string;
  source: HydraTextDocument;
}): Promise<HydraKnowledgeWriteResult> {
  if (params.source.id.includes(",")) throw new HydraError(COMMA_ID_ERROR);
  const parsed = await ingestTextDocuments(params.collection, [params.source]);
  return knowledgeWriteResult(parsed, params.source.id);
}

// Several items in one request. The result is positional: one entry per
// input, matched by id when HydraDB echoes it and by index otherwise, so a
// caller can record each item's outcome separately. An item HydraDB returned
// nothing for comes back "failed" with HYDRA_NO_RESULT_ERROR, which a
// resumable caller treats as "retry", not "rejected".
export const HYDRA_MAX_DOCUMENT_BATCH = 25;
export const HYDRA_NO_RESULT_ERROR =
  "The memory service accepted the request but returned no result";

// An id with a comma is refused here (HydraDB answers 400 for the whole
// request); the rest of the batch is still sent.
async function ingestBatch<T extends { id: string }>(
  items: T[],
  send: (sendable: T[]) => Promise<IngestEnvelope>,
): Promise<HydraKnowledgeWriteResult[]> {
  const sendable = items.filter((item) => !item.id.includes(","));
  const results =
    sendable.length > 0 ? ((await send(sendable)).data?.results ?? []) : [];
  return items.map((source) => {
    if (source.id.includes(",")) {
      return { id: source.id, status: "failed", error: COMMA_ID_ERROR };
    }
    const item =
      results.find((entry) => entry.id === source.id) ??
      results[sendable.indexOf(source)];
    if (!item) {
      return { id: source.id, status: "failed", error: HYDRA_NO_RESULT_ERROR };
    }
    if (item.error)
      return { id: source.id, status: "failed", error: item.error };
    if (item.status === "failed" || item.status === "errored") {
      return {
        id: source.id,
        status: "failed",
        error: item.error_code ?? "The memory service rejected the item",
      };
    }
    return { id: source.id, status: toIndexingStatus(item.status) };
  });
}

export async function hydraIngestTextDocumentBatch(
  params: {
    collection: string;
    sources: HydraTextDocument[];
  } & HydraCallOptions,
): Promise<HydraKnowledgeWriteResult[]> {
  return ingestBatch(params.sources, (documents) =>
    ingestTextDocuments(params.collection, documents, params),
  );
}

// --- Connected apps: app sources -------------------------------------------
//
// Only what a connector read from another app (the Sources pipeline: Gmail,
// Calendar, Slack, Fireflies, HubSpot) is app knowledge. An item is
// classified by `kind`, names its `provider` and the provider's own id
// (`external_id`), and carries its content in `fields`, whose `kind` must
// match the item's - so the item-level kind is taken from the fields.

export type HydraAppFields =
  | {
      kind: "email";
      subject: string;
      body: string;
      created_at?: string;
      url?: string;
    }
  | {
      kind: "message";
      body: string;
      thread_id?: string;
      created_at?: string;
      url?: string;
    }
  | {
      kind: "meeting";
      title: string;
      body: string;
      started_at?: string;
      url?: string;
    }
  | {
      kind: "comment";
      body: string;
      created_at?: string;
      url?: string;
    }
  | {
      kind: "custom";
      body: string;
      data: Record<string, string>;
    };

export type HydraAppKind = HydraAppFields["kind"];

export interface HydraAppItem {
  id: string;
  // The connector namespace, e.g. "slack", "gmail", "hubspot".
  provider: string;
  // The item's own id in the source app, stable across syncs.
  externalId: string;
  title: string;
  url?: string;
  timestamp: string;
  fields: HydraAppFields;
  // HydraDB caps this at 1 KiB per item - keep it to a few short tags.
  additionalMetadata?: Record<string, string>;
}

export function appKnowledgePayload(
  database: string,
  collection: string,
  item: HydraAppItem,
) {
  return {
    id: item.id,
    database,
    collection,
    kind: item.fields.kind,
    provider: item.provider,
    external_id: item.externalId,
    title: item.title,
    ...(item.url ? { url: item.url } : {}),
    timestamp: item.timestamp,
    fields: item.fields,
    ...(item.additionalMetadata
      ? { additional_metadata: item.additionalMetadata }
      : {}),
  };
}

export async function hydraIngestAppKnowledgeBatch(params: {
  collection: string;
  items: HydraAppItem[];
}): Promise<HydraKnowledgeWriteResult[]> {
  return ingestBatch(params.items, (items) => {
    const { database } = requireConfig();
    const form = new FormData();
    form.set("type", "knowledge");
    form.set("database", database);
    form.set("collection", params.collection);
    form.set("upsert", "true");
    form.set(
      "app_knowledge",
      JSON.stringify(
        items.map((item) =>
          appKnowledgePayload(database, params.collection, item),
        ),
      ),
    );
    return hydraFetch("/context/ingest", ingestEnvelope, {
      method: "POST",
      body: form,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
  });
}

const statusEnvelope = z.object({
  data: z
    .object({
      statuses: z
        .array(
          z.object({
            id: z.string().optional(),
            indexing_status: z.string().nullable().optional(),
            error_message: z.string().nullable().optional(),
            error_code: z.string().nullable().optional(),
          }),
        )
        .default([]),
    })
    .nullable()
    .optional(),
  error: envelopeError,
});

export async function hydraKnowledgeStatus(params: {
  collection: string;
  id: string;
}): Promise<{ status: HydraIndexingStatus; found: boolean; error?: string }> {
  const { database } = requireConfig();
  const parsed = await hydraFetch("/context/status", statusEnvelope, {
    method: "GET",
    query: { database, collection: params.collection, ids: params.id },
  });
  const entry =
    parsed.data?.statuses.find((s) => s.id === params.id) ??
    parsed.data?.statuses[0];
  // HydraDB reports an id it hasn't stored (yet) as errored/FILE_NOT_FOUND -
  // that's "not landed", not an indexing failure.
  if (entry?.error_code === "FILE_NOT_FOUND") {
    return { status: "queued", found: false };
  }
  const status = toIndexingStatus(entry?.indexing_status);
  // Failures can come back with an empty message - fall back to the code.
  const message =
    entry?.error_message && entry.error_message.length > 0
      ? entry.error_message
      : entry?.error_code && entry.error_code.length > 0
        ? entry.error_code
        : undefined;
  return {
    status,
    found: entry !== undefined,
    ...(status === "failed" && message ? { error: message } : {}),
  };
}

const deleteEnvelope = z.object({
  data: z
    .object({ deleted_count: z.number().optional() })
    .nullable()
    .optional(),
  error: envelopeError,
});

type HydraDelete = { collection: string; ids: string[] } & HydraCallOptions;

async function deleteContext(
  params: HydraDelete & { type: Exclude<HydraCorpus, "all"> },
): Promise<number> {
  const { database } = requireConfig(params.auth);
  if (params.ids.length === 0) return 0;
  const parsed = await hydraFetch("/context", deleteEnvelope, {
    method: "DELETE",
    auth: params.auth,
    timeoutMs: params.timeoutMs,
    // Without strict mode HydraDB answers 200 even when nothing was removed
    // (e.g. a source still indexing). Strict turns that into 404 / 409 so a
    // delete that didn't happen can't be mistaken for one that did.
    headers: {
      "Content-Type": "application/json",
      "X-HydraDB-Delete-Status": "strict",
    },
    body: JSON.stringify({
      database,
      collection: params.collection,
      ids: params.ids,
      type: params.type,
    }),
  });
  return parsed.data?.deleted_count ?? 0;
}

export function hydraDeleteKnowledge(params: HydraDelete): Promise<number> {
  return deleteContext({ ...params, type: "knowledge" });
}

export function hydraDeleteMemories(params: HydraDelete): Promise<number> {
  return deleteContext({ ...params, type: "memory" });
}

const inspectEnvelope = z.object({
  data: z
    .object({ presigned_url: z.string().nullable().optional() })
    .nullable()
    .optional(),
  error: envelopeError,
});

// Time-limited link to the original uploaded file, or null when HydraDB kept
// no original (app sources are text-only).
export async function hydraKnowledgeDownloadUrl(params: {
  collection: string;
  id: string;
}): Promise<string | null> {
  const { database } = requireConfig();
  const parsed = await hydraFetch("/context/inspect", inspectEnvelope, {
    method: "GET",
    query: {
      database,
      collection: params.collection,
      id: params.id,
      // Ask for the link itself rather than the extracted file content.
      mode: "url",
      expiry_seconds: "600",
    },
  });
  const url = parsed.data?.presigned_url;
  return url && url.length > 0 ? url : null;
}

// --- Memories as the system of record -------------------------------------
//
// HydraDB is the only memory store: each memory is one item with a stable id
// (so a retried save upserts instead of duplicating), its bucket in
// additional_metadata, and its opening text as the title - the list endpoint
// returns titles, not bodies, so the title is what Settings displays.

export const HYDRA_MEMORY_TITLE_CHARS = 200;

export interface HydraMemoryWrite {
  id: string;
  text: string;
  bucket: string;
  // Extra tags stored next to the bucket (provenance). The bucket wins on
  // a key clash.
  metadata?: Omit<HydraMemoryMetadata, "bucket">;
}

// Up to HYDRA_MAX_MEMORY_BATCH memories in one request. Returns the ids that
// landed; a per-item rejection is reported, not thrown.
export const HYDRA_MAX_MEMORY_BATCH = 50;

export async function hydraSaveMemories(
  params: {
    collection: string;
    items: HydraMemoryWrite[];
  } & HydraCallOptions,
): Promise<{ ids: string[]; errors: string[]; unacknowledged: number }> {
  const { database } = requireConfig(params.auth);
  if (params.items.length === 0)
    return { ids: [], errors: [], unacknowledged: 0 };
  const items = params.items.slice(0, HYDRA_MAX_MEMORY_BATCH);
  const form = new FormData();
  form.set("type", "memory");
  form.set("database", database);
  form.set("collection", params.collection);
  form.set("upsert", "true");
  form.set(
    "memories",
    JSON.stringify(
      items.map((item) => ({
        id: item.id,
        title: item.text.slice(0, HYDRA_MEMORY_TITLE_CHARS),
        text: item.text,
        // Saved memories are already distilled facts - store them verbatim.
        infer: false,
        additional_metadata: { ...item.metadata, bucket: item.bucket },
      })),
    ),
  );

  const parsed = await hydraFetch("/context/ingest", ingestEnvelope, {
    method: "POST",
    body: form,
    timeoutMs: params.timeoutMs ?? UPLOAD_TIMEOUT_MS,
    auth: params.auth,
  });
  const results = parsed.data?.results ?? [];
  const ids: string[] = [];
  const errors: string[] = [];
  for (const r of results) {
    if (r.error) errors.push(r.error);
    else if (r.id) ids.push(r.id);
  }
  // Items with no result at all weren't confirmed either way - callers must
  // not treat them as saved.
  return {
    ids,
    errors,
    unacknowledged: items.length - ids.length - errors.length,
  };
}

export async function hydraSaveMemory(
  params: {
    collection: string;
  } & HydraMemoryWrite,
): Promise<string> {
  const { collection, ...item } = params;
  const { ids, errors } = await hydraSaveMemories({
    collection,
    items: [item],
  });
  const [first] = ids;
  if (first) return first;
  throw new HydraError(errors[0] ?? "The memory service returned no result");
}

const memoryListEnvelope = z.object({
  data: z
    .object({
      user_memories: z
        .array(
          z.object({
            memory_id: z.string().nullable().optional(),
            id: z.string().nullable().optional(),
            title: z.string().nullable().optional(),
            description: z.string().nullable().optional(),
            timestamp: z.string().nullable().optional(),
            additional_metadata: hydraMemoryMetadata.nullable().optional(),
          }),
        )
        .nullable()
        .optional(),
      total: z.number().optional(),
      pagination: z
        .object({ has_next: z.boolean().optional() })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  error: envelopeError,
});

export interface HydraMemoryItem {
  id: string;
  text: string;
  bucket?: string;
  timestamp?: string;
  metadata?: HydraMemoryMetadata;
}

export const HYDRA_MAX_LIST_PAGE_SIZE = 100;

export async function hydraListMemories(params: {
  collection: string;
  page: number;
  pageSize: number;
  bucket?: string;
}): Promise<{ items: HydraMemoryItem[]; hasNext: boolean; total?: number }> {
  const { database } = requireConfig();
  const parsed = await hydraFetch("/context/list", memoryListEnvelope, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      database,
      collection: params.collection,
      type: "memory",
      page: Math.max(1, params.page),
      page_size: Math.min(
        Math.max(1, params.pageSize),
        HYDRA_MAX_LIST_PAGE_SIZE,
      ),
      ...(params.bucket
        ? { filters: { additional_metadata: { bucket: params.bucket } } }
        : {}),
    }),
  });

  const rows = parsed.data?.user_memories ?? [];
  const items: HydraMemoryItem[] = [];
  for (const row of rows) {
    const id = row.memory_id ?? row.id;
    if (!id) continue;
    items.push({
      id,
      text: row.title ?? row.description ?? "",
      bucket: row.additional_metadata?.bucket,
      timestamp: row.timestamp ?? undefined,
      ...(row.additional_metadata ? { metadata: row.additional_metadata } : {}),
    });
  }
  return {
    items,
    hasNext: parsed.data?.pagination?.has_next ?? false,
    total: parsed.data?.total,
  };
}

const knowledgeListEnvelope = z.object({
  data: z
    .object({
      sources: z
        .array(
          z.object({
            id: z.string().nullable().optional(),
            title: z.string().nullable().optional(),
            // Free-form tags; values that aren't strings are dropped.
            additional_metadata: z
              .record(z.string(), z.string().optional().catch(undefined))
              .nullable()
              .optional()
              .catch(undefined),
          }),
        )
        .nullable()
        .optional(),
      pagination: z
        .object({ has_next: z.boolean().optional() })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  error: envelopeError,
});

export interface HydraKnowledgeSourceItem {
  id: string;
  title?: string;
  metadata: Record<string, string>;
}

// Knowledge sources in a collection whose tags match `filter` exactly.
export async function hydraListKnowledgeSources(params: {
  collection: string;
  filter: Record<string, string>;
  page?: number;
  pageSize?: number;
  timeoutMs?: number;
  auth?: HydraAuth;
}): Promise<{ items: HydraKnowledgeSourceItem[]; hasNext: boolean }> {
  const { database } = requireConfig(params.auth);
  const parsed = await hydraFetch("/context/list", knowledgeListEnvelope, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    auth: params.auth,
    timeoutMs: params.timeoutMs,
    body: JSON.stringify({
      database,
      collection: params.collection,
      type: "knowledge",
      page: Math.max(1, params.page ?? 1),
      page_size: Math.min(
        Math.max(1, params.pageSize ?? HYDRA_MAX_LIST_PAGE_SIZE),
        HYDRA_MAX_LIST_PAGE_SIZE,
      ),
      filters: { additional_metadata: params.filter },
    }),
  });

  const items: HydraKnowledgeSourceItem[] = [];
  for (const row of parsed.data?.sources ?? []) {
    if (!row.id) continue;
    const metadata: Record<string, string> = {};
    for (const [key, value] of Object.entries(row.additional_metadata ?? {})) {
      if (value !== undefined) metadata[key] = value;
    }
    items.push({
      id: row.id,
      ...(row.title ? { title: row.title } : {}),
      metadata,
    });
  }
  return { items, hasNext: parsed.data?.pagination?.has_next ?? false };
}

// Remove a whole collection and everything in it - including items still
// indexing, which per-id deletes refuse. Returns false if it didn't exist.
export async function hydraDeleteCollection(
  collection: string,
  options: HydraCallOptions = {},
): Promise<boolean> {
  const { database } = requireConfig(options.auth);
  try {
    await hydraFetch(
      "/databases/collections",
      z.object({ error: envelopeError }),
      {
        ...options,
        method: "DELETE",
        query: { database, collection },
      },
    );
    return true;
  } catch (err) {
    if (err instanceof HydraError && err.status === 404) return false;
    throw err;
  }
}
