import { createHash } from "node:crypto";
import { z } from "zod";
import { createCatalogCache } from "~/server/clients/catalog-cache";
import { CLAUDE_MODEL_ID_PATTERN } from "~/server/api/routers/trustclaw/createInstance.schema";

// Live Claude catalog from Anthropic's Models API (GET /v1/models - free,
// read-only), listed with the caller's own key so it shows exactly the models
// that key can run. New Claude releases appear here without a deploy; the
// static list below only covers keyless users and API outages.

const ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models";
const MAX_PAGES = 10;

const claudeModelSchema = z.object({
  id: z.string(),
  label: z.string(),
  contextWindow: z.number().int().nullable(),
  maxOutputTokens: z.number().int().nullable(),
  supportsStructuredOutput: z.boolean(),
});
export type ClaudeModel = z.infer<typeof claudeModelSchema>;

export type ClaudeCatalog = { models: ClaudeModel[]; live: boolean };

const modelsPageSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      display_name: z.string(),
      max_input_tokens: z.number().int().nullish(),
      max_tokens: z.number().int().nullish(),
      capabilities: z
        .object({
          structured_outputs: z.object({ supported: z.boolean() }).nullish(),
        })
        .nullish(),
    }),
  ),
  has_more: z.boolean(),
  last_id: z.string().nullish(),
});

// Shown when there's no key to list with (or Anthropic is unreachable).
// Newest first within each family. Verified against Anthropic's catalog
// 2026-10-20.
const FALLBACK_CLAUDE_MODELS: ClaudeModel[] = [
  {
    id: "claude-fable-5-1",
    label: "Claude Fable 5.1",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-fable-5",
    label: "Claude Fable 5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-opus-5",
    label: "Claude Opus 5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-opus-4-8",
    label: "Claude Opus 4.8",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-opus-4-7",
    label: "Claude Opus 4.7",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-sonnet-4-5-20250929",
    label: "Claude Sonnet 4.5",
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    supportsStructuredOutput: true,
  },
  {
    id: "claude-haiku-4-5-20251001",
    label: "Claude Haiku 4.5",
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    supportsStructuredOutput: true,
  },
];

const catalogCache = createCatalogCache({
  name: "claude-models",
  schema: z.array(claudeModelSchema),
  ttlSeconds: 60 * 60,
  failureTtlSeconds: 5 * 60,
});

// Never the raw key: cache entries are addressed by a hash of it.
function cacheKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 32);
}

async function fetchCatalog(apiKey: string): Promise<ClaudeModel[]> {
  const models: ClaudeModel[] = [];
  let afterId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(ANTHROPIC_MODELS_URL);
    url.searchParams.set("limit", "1000");
    if (afterId) url.searchParams.set("after_id", afterId);
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Anthropic /v1/models returned ${res.status}`);
    const body = modelsPageSchema.parse(await res.json());
    for (const m of body.data) {
      if (!CLAUDE_MODEL_ID_PATTERN.test(m.id)) continue;
      models.push({
        id: m.id,
        label: m.display_name,
        contextWindow: m.max_input_tokens ?? null,
        maxOutputTokens: m.max_tokens ?? null,
        supportsStructuredOutput:
          m.capabilities?.structured_outputs?.supported ?? false,
      });
    }
    if (!body.has_more || !body.last_id) break;
    afterId = body.last_id;
  }
  if (models.length === 0) throw new Error("Anthropic listed no Claude models");
  return models;
}

// The Claude models this key can use, newest first as Anthropic lists them.
// Cached per key for an hour. Never throws: without a key, or when listing
// fails, returns the static fallback (live: false).
export async function getClaudeCatalog(
  apiKey: string | null,
): Promise<ClaudeCatalog> {
  if (!apiKey) return { models: FALLBACK_CLAUDE_MODELS, live: false };
  const { value, live } = await catalogCache(
    cacheKey(apiKey),
    () => fetchCatalog(apiKey),
    FALLBACK_CLAUDE_MODELS,
  );
  return { models: value, live };
}

export async function findClaudeModel(
  apiKey: string | null,
  modelId: string,
): Promise<ClaudeModel | null> {
  const { models } = await getClaudeCatalog(apiKey);
  return models.find((m) => m.id === modelId) ?? null;
}
