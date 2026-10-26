import "server-only";

// Apify HTTP client for the Competitor Deal Radar (docs/competitor-radar.md).
// fetch-based, Bearer auth from APIFY_TOKEN, every response checked by zod.
// Error messages never contain the query string (webhooks= carries the
// webhook secret), the token or the request init.
import { z } from "zod";
import { env } from "~/env";
import type { RadarActorName } from "~/server/radar/config";
import { RADAR_NOT_CONFIGURED_MESSAGE } from "~/server/radar/runtime";
import { jsonValueSchema, type JsonValue } from "~/server/radar/types";

export const APIFY_BASE = "https://api.apify.com/v2";

export const APIFY_RUN_STATUSES = [
  "READY",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "TIMING-OUT",
  "TIMED-OUT",
  "ABORTING",
  "ABORTED",
] as const;
export type ApifyRunStatus = (typeof APIFY_RUN_STATUSES)[number];

export const APIFY_TERMINAL_STATUSES: ReadonlySet<ApifyRunStatus> =
  new Set<ApifyRunStatus>(["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"]);

// status null = network/timeout (outcome unknown for starts).
// retryable: GETs on 429 | 5xx | null; starts only on 429 (a definite
// rejection), since a 5xx or lost response may follow a created, billed run.
// errorType = Apify's error.type when present.
export class ApifyError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
    readonly errorType: string | null,
  ) {
    super(message);
    this.name = "ApifyError";
  }
}

// Apify refuses a start when the account has too many runs going at once
// (actor-memory-limit-exceeded / concurrent-runs limit, HTTP 402). Unlike the
// monthly usage limit it clears as other runs finish.
const CAPACITY_ERROR = /memory-limit|concurrent/i;

export function isApifyCapacityError(e: ApifyError): boolean {
  return CAPACITY_ERROR.test(`${e.errorType ?? ""} ${e.message}`);
}

export function isApifyPlanLimitError(e: ApifyError): boolean {
  if (isApifyCapacityError(e)) return false;
  if (e.status === 402) return true;
  if (e.status === 429) return false;
  const text = `${e.errorType ?? ""} ${e.message}`;
  return /limit/i.test(text);
}

// A run can also hit a plan limit AFTER starting: verified live 2026-10-13,
// the profile scraper on the free plan finished SUCCEEDED with statusMessage
// "free user item limit exceeded" and one item
// { error: "Free users are limited to 10 items per run. ..." } instead of
// the 15 profiles requested. The employees actor only logs
// "Free users are limited up to 25 items per run" (empty statusMessage).
const ITEM_LIMIT_PATTERN =
  /free users? (are )?limited|item limit exceeded|upgrade to a paid plan/i;

export function isApifyItemLimitText(text: string | null | undefined): boolean {
  return typeof text === "string" && ITEM_LIMIT_PATTERN.test(text);
}

// The actors' error rows: an object with a string "error" and no "id".
export function apifyErrorItemText(item: JsonValue): string | null {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return null;
  }
  const error = item.error;
  return typeof error === "string" && item.id === undefined ? error : null;
}

export type ApifyRun = {
  id: string;
  actId: string;
  status: ApifyRunStatus;
  defaultDatasetId: string;
  startedAt: string;
  finishedAt: string | null;
  statusMessage: string | null;
  usageTotalUsd: number | null;
};

export type ApifyAdHocWebhook = {
  eventTypes: string[];
  requestUrl: string;
  payloadTemplate: string;
  headersTemplate?: string;
  idempotencyKey: string;
  description: string;
};

const RADAR_WEBHOOK_EVENTS = [
  "ACTOR.RUN.SUCCEEDED",
  "ACTOR.RUN.FAILED",
  "ACTOR.RUN.TIMED_OUT",
  "ACTOR.RUN.ABORTED",
];

export function buildRadarWebhook(a: {
  radarRunId: string;
  attempt: number;
  requestUrl: string;
  secret: string;
  transport: "header" | "query";
}): ApifyAdHocWebhook {
  const payloadTemplate = `{"radarRunId":"${a.radarRunId}","apifyRunId":{{resource.id}},"status":{{resource.status}},"datasetId":{{resource.defaultDatasetId}},"eventType":{{eventType}}}`;
  const base = {
    eventTypes: [...RADAR_WEBHOOK_EVENTS],
    payloadTemplate,
    idempotencyKey: `radar-${a.radarRunId}-${a.attempt}`,
    description: `radar run ${a.radarRunId}`,
  };
  if (a.transport === "query") {
    const sep = a.requestUrl.includes("?") ? "&" : "?";
    return {
      ...base,
      requestUrl: `${a.requestUrl}${sep}s=${encodeURIComponent(a.secret)}`,
    };
  }
  return {
    ...base,
    requestUrl: a.requestUrl,
    headersTemplate: JSON.stringify({ "X-Radar-Webhook-Secret": a.secret }),
  };
}

// ---- Wire schemas -------------------------------------------------------

const apifyErrorBody = z
  .object({
    error: z
      .object({
        type: z.string().nullish(),
        message: z.string().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const runSchema = z
  .object({
    id: z.string(),
    actId: z.string(),
    status: z.enum(APIFY_RUN_STATUSES),
    defaultDatasetId: z.string(),
    startedAt: z.string(),
    finishedAt: z.string().nullish(),
    statusMessage: z.string().nullish(),
    usageTotalUsd: z.number().nullish(),
  })
  .passthrough();

const runEnvelope = z.object({ data: runSchema });

const runListEnvelope = z.object({
  data: z.object({
    items: z.array(
      z
        .object({
          id: z.string(),
          actId: z.string(),
          status: z.enum(APIFY_RUN_STATUSES),
          startedAt: z.string(),
        })
        .passthrough(),
    ),
  }),
});

const actorEnvelope = z.object({
  data: z.object({ id: z.string() }).passthrough(),
});

const datasetItems = z.array(jsonValueSchema);

// ---- Transport ------------------------------------------------------------

const START_TIMEOUT_MS = 30_000;
const GET_TIMEOUT_MS = 30_000;
const DATASET_TIMEOUT_MS = 60_000;
const GET_RETRIES = 3;
const GET_RETRY_BASE_MS = 500;

type Method = "GET" | "POST";

type QueryValue = string | number | undefined;

function requireToken(): string {
  const token = env.APIFY_TOKEN;
  if (!token) {
    throw new ApifyError(
      RADAR_NOT_CONFIGURED_MESSAGE,
      null,
      false,
      "not_configured",
    );
  }
  return token;
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value));
  }
  const qs = params.toString();
  return `${APIFY_BASE}${path}${qs ? `?${qs}` : ""}`;
}

function isRetryableStatus(method: Method, status: number | null): boolean {
  if (status === 429) return true;
  if (method !== "GET") return false;
  return status === null || status >= 500;
}

async function errorFromResponse(
  method: Method,
  path: string,
  res: Response,
): Promise<ApifyError> {
  let type: string | null = null;
  let detail = "";
  const text = await res.text().catch(() => "");
  try {
    const parsed = apifyErrorBody.safeParse(JSON.parse(text));
    if (parsed.success && parsed.data.error) {
      type = parsed.data.error.type ?? null;
      detail = parsed.data.error.message ?? "";
    }
  } catch {
    // non-JSON error body: keep the status only
  }
  const suffix = detail ? `: ${detail.slice(0, 300)}` : "";
  return new ApifyError(
    `Apify ${method} ${path} failed (${res.status})${suffix}`,
    res.status,
    isRetryableStatus(method, res.status),
    type,
  );
}

function networkError(method: Method, path: string, e: Error): ApifyError {
  const kind =
    e.name === "TimeoutError" || e.name === "AbortError"
      ? "timeout"
      : "network";
  return new ApifyError(
    `Apify ${method} ${path} failed (${kind})`,
    null,
    isRetryableStatus(method, null),
    kind,
  );
}

function invalidResponse(method: Method, path: string, status: number) {
  return new ApifyError(
    `Apify ${method} ${path} returned an unexpected response`,
    status,
    false,
    "invalid_response",
  );
}

async function sendOnce(
  method: Method,
  path: string,
  o: {
    query?: Record<string, QueryValue>;
    body?: string;
    timeoutMs: number;
    accept?: string;
  },
): Promise<Response> {
  const token = requireToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: o.accept ?? "application/json",
  };
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(buildUrl(path, o.query), {
      method,
      headers,
      body: o.body,
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (e) {
    throw networkError(
      method,
      path,
      e instanceof Error ? e : new Error("fetch failed"),
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// GET with up to GET_RETRIES retries on 429 / 5xx / network (500 ms, x2,
// jitter). Non-retryable statuses return immediately for the caller to map.
async function getWithRetry(
  path: string,
  o: {
    query?: Record<string, QueryValue>;
    timeoutMs?: number;
    allow?: readonly number[];
    accept?: string;
  } = {},
): Promise<Response> {
  let lastError: ApifyError | null = null;
  for (let attempt = 0; attempt <= GET_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = GET_RETRY_BASE_MS * 2 ** (attempt - 1);
      await sleep(delay + Math.floor(Math.random() * (delay / 2)));
    }
    let res: Response;
    try {
      res = await sendOnce("GET", path, {
        query: o.query,
        timeoutMs: o.timeoutMs ?? GET_TIMEOUT_MS,
        accept: o.accept,
      });
    } catch (e) {
      if (e instanceof ApifyError && e.retryable) {
        lastError = e;
        continue;
      }
      throw e;
    }
    if (res.ok || o.allow?.includes(res.status)) return res;
    const error = await errorFromResponse("GET", path, res);
    if (!error.retryable) throw error;
    lastError = error;
  }
  throw (
    lastError ?? new ApifyError(`Apify GET ${path} failed`, null, true, null)
  );
}

async function readJson(method: Method, path: string, res: Response) {
  try {
    return jsonValueSchema.parse(await res.json());
  } catch {
    throw invalidResponse(method, path, res.status);
  }
}

function toRun(run: z.infer<typeof runSchema>): ApifyRun {
  return {
    id: run.id,
    actId: run.actId,
    status: run.status,
    defaultDatasetId: run.defaultDatasetId,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    statusMessage: run.statusMessage ?? null,
    usageTotalUsd: run.usageTotalUsd ?? null,
  };
}

function parseRun(
  method: Method,
  path: string,
  res: Response,
  json: JsonValue,
) {
  const parsed = runEnvelope.safeParse(json);
  if (!parsed.success) throw invalidResponse(method, path, res.status);
  return toRun(parsed.data.data);
}

// ---- Public API -----------------------------------------------------------

export async function startActorRun(a: {
  actorName: RadarActorName;
  input: Record<string, JsonValue>;
  webhooks: ApifyAdHocWebhook[];
  timeoutSecs: number;
  maxItems?: number;
  maxTotalChargeUsd?: number;
}): Promise<ApifyRun> {
  const path = `/acts/${encodeURIComponent(a.actorName)}/runs`;
  const query: Record<string, QueryValue> = {
    timeout: a.timeoutSecs,
    maxItems: a.maxItems,
    maxTotalChargeUsd: a.maxTotalChargeUsd,
  };
  if (a.webhooks.length > 0) {
    query.webhooks = Buffer.from(JSON.stringify(a.webhooks), "utf8").toString(
      "base64",
    );
  }
  // No retry: starting a run is not idempotent.
  const res = await sendOnce("POST", path, {
    query,
    body: JSON.stringify(a.input),
    timeoutMs: START_TIMEOUT_MS,
  });
  if (!res.ok) throw await errorFromResponse("POST", path, res);
  return parseRun("POST", path, res, await readJson("POST", path, res));
}

export async function getActorRun(runId: string): Promise<ApifyRun> {
  const path = `/actor-runs/${encodeURIComponent(runId)}`;
  const res = await getWithRetry(path);
  return parseRun("GET", path, res, await readJson("GET", path, res));
}

export async function abortActorRun(runId: string): Promise<void> {
  const path = `/actor-runs/${encodeURIComponent(runId)}/abort`;
  const res = await sendOnce("POST", path, { timeoutMs: GET_TIMEOUT_MS });
  // 400/404: the run already finished or is gone - nothing to abort.
  if (res.ok || res.status === 400 || res.status === 404) return;
  throw await errorFromResponse("POST", path, res);
}

export async function listActorRuns(
  actorName: RadarActorName,
  o: { limit: number },
): Promise<
  Array<{
    id: string;
    actId: string;
    status: ApifyRunStatus;
    startedAt: string;
  }>
> {
  const path = `/acts/${encodeURIComponent(actorName)}/runs`;
  const res = await getWithRetry(path, {
    query: { desc: "true", limit: o.limit },
  });
  const parsed = runListEnvelope.safeParse(await readJson("GET", path, res));
  if (!parsed.success) throw invalidResponse("GET", path, res.status);
  return parsed.data.data.items.map((r) => ({
    id: r.id,
    actId: r.actId,
    status: r.status,
    startedAt: r.startedAt,
  }));
}

export async function getRunInput(runId: string): Promise<JsonValue | null> {
  const path = `/actor-runs/${encodeURIComponent(runId)}/key-value-store/records/INPUT`;
  const res = await getWithRetry(path, { allow: [404] });
  if (res.status === 404) return null;
  return readJson("GET", path, res);
}

// The run's log as plain text (at most maxChars, the head of the log), or
// null when Apify has none. Used only for short roster runs: the employees
// actor reports the free-plan item cap in its log, not in statusMessage.
export async function getRunLog(
  runId: string,
  o: { maxChars: number },
): Promise<string | null> {
  const path = `/actor-runs/${encodeURIComponent(runId)}/log`;
  const res = await getWithRetry(path, {
    allow: [404],
    accept: "text/plain",
  });
  if (res.status === 404) return null;
  try {
    return (await res.text()).slice(0, o.maxChars);
  } catch {
    throw invalidResponse("GET", path, res.status);
  }
}

const actorIdCache = new Map<RadarActorName, string>();

export async function resolveActorId(
  actorName: RadarActorName,
): Promise<string> {
  const cached = actorIdCache.get(actorName);
  if (cached) return cached;
  const path = `/acts/${encodeURIComponent(actorName)}`;
  const res = await getWithRetry(path);
  const parsed = actorEnvelope.safeParse(await readJson("GET", path, res));
  if (!parsed.success) throw invalidResponse("GET", path, res.status);
  actorIdCache.set(actorName, parsed.data.data.id);
  return parsed.data.data.id;
}

// No clean=true: with clean/skipEmpty a page can be short while more items
// remain. The caller advances offset += limit and stops at offset >= total.
export async function getDatasetItems(
  datasetId: string,
  o: { offset: number; limit: number },
): Promise<{ items: JsonValue[]; total: number | null }> {
  const path = `/datasets/${encodeURIComponent(datasetId)}/items`;
  const res = await getWithRetry(path, {
    query: { offset: o.offset, limit: o.limit, format: "json" },
    timeoutMs: DATASET_TIMEOUT_MS,
  });
  const parsed = datasetItems.safeParse(await readJson("GET", path, res));
  if (!parsed.success) throw invalidResponse("GET", path, res.status);
  const header = res.headers.get("X-Apify-Pagination-Total");
  const total = header !== null && /^\d+$/.test(header) ? Number(header) : null;
  return { items: parsed.data, total };
}
