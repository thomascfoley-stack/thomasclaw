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

// --- Wire schemas ---------------------------------------------------------

const envelopeError = z
  .object({ code: z.string().optional(), message: z.string().optional() })
  .nullable()
  .optional();

const hydraChunk = z.object({
  chunk_uuid: z.string().optional(),
  id: z.string().optional(),
  chunk_content: z.string().default(""),
  source_type: z.string().optional(),
  source_title: z.string().optional(),
  source_last_updated_time: z.string().optional(),
  relevancy_score: z.number().optional(),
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
  type: z.string().optional(),
});

const hydraRelationEvidence = z.object({
  canonical_predicate: z.string().optional(),
  raw_predicate: z.string().optional(),
  context: z.string().optional(),
  confidence: z.number().optional(),
  timestamp: z.string().optional(),
  synthesized: z.boolean().optional(),
});

const hydraTriplet = z.object({
  source: hydraEntity,
  target: hydraEntity,
  relations: z.array(hydraRelationEvidence).default([]),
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
            status: z.string().optional(),
            error: z.string().nullable().optional(),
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
}

export interface HydraRelation {
  subject: string;
  predicate: string;
  object: string;
  context?: string;
  confidence?: number;
  timestamp?: string;
}

// --- Transport ------------------------------------------------------------

class HydraError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "HydraError";
  }
}

function requireConfig(): {
  apiKey: string;
  database: string;
  baseUrl: string;
} {
  const apiKey = env.HYDRADB_API_KEY;
  const database = env.HYDRADB_DATABASE;
  if (!apiKey || !database) {
    throw new HydraError(
      "HydraDB is not configured (HYDRADB_API_KEY and HYDRADB_DATABASE required)",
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
  init: RequestInit & { query?: Record<string, string | undefined> },
): Promise<T> {
  const { apiKey, baseUrl } = requireConfig();
  const url = new URL(baseUrl + path);
  for (const [k, v] of Object.entries(init.query ?? {})) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("API-Version", "2");
  headers.set("Accept", "application/json");

  const res = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const text = await res.text();
  const body: JsonValue = text ? parseJson(text) : null;

  if (!res.ok) {
    const err = z.object({ error: envelopeError }).safeParse(body);
    const apiMessage = err.success ? err.data.error?.message : undefined;
    const message =
      apiMessage && apiMessage.length > 0
        ? apiMessage
        : `HydraDB ${init.method ?? "GET"} ${path} failed (${res.status})`;
    const code = err.success ? err.data.error?.code : undefined;
    throw new HydraError(message, res.status, code);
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

export async function hydraQuery(params: {
  query: string;
  type?: HydraCorpus;
  maxResults?: number;
  collection?: string;
  // "fast" for per-turn recall; omit for HydraDB's default (reranking +
  // deeper graph traversal) on explicit tool calls.
  mode?: "fast" | "thinking";
}): Promise<{ hits: HydraSearchHit[] }> {
  const { database } = requireConfig();
  const maxResults = Math.min(
    Math.max(1, params.maxResults ?? 10),
    HYDRA_MAX_RESULTS,
  );

  const parsed = await hydraFetch("/query", queryEnvelope, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      database,
      collection: params.collection ?? env.HYDRADB_COLLECTION,
      query: params.query.slice(0, 8000),
      type: params.type ?? "all",
      query_by: "hybrid",
      max_results: maxResults,
      graph_context: true,
      ...(params.mode ? { mode: params.mode } : {}),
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
      content: c.chunk_content,
      title: c.source_title ?? (c.id ? titleById.get(c.id) : undefined),
      sourceId: c.id,
      sourceType: c.source_type,
      relevance:
        c.relevancy_score === undefined
          ? undefined
          : Math.round(c.relevancy_score * 100) / 100,
      updatedAt: c.source_last_updated_time,
    }));

  return { hits };
}

function entityLabel(e: { name: string; entity_id?: string }): string {
  if (e.name.length > 0) return e.name;
  if (e.entity_id && e.entity_id.length > 0) return e.entity_id;
  return "?";
}

export async function hydraRelations(params: {
  sourceId?: string;
  type?: Exclude<HydraCorpus, "all">;
  limit?: number;
  collection?: string;
}): Promise<{ relations: HydraRelation[]; truncated: boolean }> {
  const { database } = requireConfig();
  const limit = Math.min(Math.max(1, params.limit ?? 50), HYDRA_MAX_RELATIONS);

  const parsed = await hydraFetch("/context/relations", relationsEnvelope, {
    method: "GET",
    query: {
      database,
      collection: params.collection ?? env.HYDRADB_COLLECTION,
      id: params.sourceId,
      type: params.type,
      limit: String(limit),
    },
  });

  const data = parsed.data ?? { relations: [] };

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
      texts.map((text) =>
        params.infer === undefined ? { text } : { text, infer: params.infer },
      ),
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
