// The swarm's only store: HydraDB. Run state and findings are sources with
// ids the coordinator chooses. No Postgres.
import { existsSync, readFileSync } from "node:fs";

export function loadEnvFile(path) {
  if (!path || !existsSync(path)) return false;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/^["']|["']$/g, "");
    if (value && process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
  return true;
}

const RETRYABLE = new Set([0, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createStore() {
  const base = (process.env.HYDRADB_BASE_URL ?? "https://api.hydradb.com").replace(/\/$/, "");
  const key = process.env.HYDRADB_API_KEY;
  const database = process.env.HYDRADB_DATABASE;
  const stats = { requests: 0, retries: 0, failures: 0, byStatus: {} };

  async function once(path, { method = "GET", query, json, form, timeoutMs = 60000 }) {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const headers = { Authorization: `Bearer ${key}`, "API-Version": "2" };
    if (json) headers["Content-Type"] = "application/json";
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: json ? JSON.stringify(json) : form ? form() : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { ok: res.ok && body?.success !== false, status: res.status, ms: Date.now() - started, data: body?.data ?? null, error: body?.error ?? null };
    } catch (error) {
      return { ok: false, status: 0, ms: Date.now() - started, data: null, error: { code: "NETWORK", message: String(error) } };
    }
  }

  // Retries what is safe to retry: every write here is an upsert by id or a
  // metadata merge, so sending it twice lands the same state.
  async function call(path, options = {}) {
    let last = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      last = await once(path, options);
      stats.requests += 1;
      stats.byStatus[last.status] = (stats.byStatus[last.status] ?? 0) + 1;
      if (last.ok || !RETRYABLE.has(last.status)) break;
      stats.retries += 1;
      await sleep(Math.min(8000, 400 * 2 ** attempt) + Math.floor(attempt * 137) % 250);
    }
    if (!last.ok) stats.failures += 1;
    return last;
  }

  function item(record) {
    return {
      id: record.id,
      title: record.title,
      kind: "custom",
      provider: "hydraspace",
      external_id: record.id,
      timestamp: new Date().toISOString(),
      fields: { kind: "custom", body: record.text },
      additional_metadata: record.meta ?? {},
    };
  }

  async function put(collection, record) {
    const response = await call("/context/ingest", {
      method: "POST",
      timeoutMs: 120000,
      form: () => {
        const form = new FormData();
        form.set("type", "knowledge");
        form.set("database", database);
        form.set("collection", collection);
        form.set("upsert", "true");
        form.set("app_knowledge", JSON.stringify([item(record)]));
        return form;
      },
    });
    const entry = (response.data?.results ?? []).find((r) => r.id === record.id) ?? response.data?.results?.[0];
    return { ok: response.ok && entry?.status !== "failed", status: response.status, ms: response.ms, error: response.error ?? entry?.error ?? null };
  }

  async function mark(collection, id, values) {
    const response = await call(`/context/${encodeURIComponent(id)}/metadata`, {
      method: "PATCH",
      json: { database, collection, additional_metadata: values },
    });
    return { ok: response.ok, status: response.status, ms: response.ms, error: response.error };
  }

  async function read(collection, ids) {
    const sources = [];
    for (let i = 0; i < ids.length; i += 100) {
      const response = await call("/context/list", {
        method: "POST",
        json: { database, collection, type: "knowledge", ids: ids.slice(i, i + 100), page: 1, page_size: 100 },
      });
      if (!response.ok) return { ok: false, status: response.status, sources, error: response.error };
      sources.push(...(response.data?.sources ?? []));
    }
    return { ok: true, status: 200, sources };
  }

  async function indexing(collection, ids) {
    const statuses = [];
    for (let i = 0; i < ids.length; i += 25) {
      const response = await call("/context/status", { query: { database, collection, ids: ids.slice(i, i + 25).join(",") } });
      statuses.push(...(response.data?.statuses ?? []));
    }
    return statuses;
  }

  async function search(collection, query, maxResults = 8) {
    const response = await call("/query", {
      method: "POST",
      json: { database, collection, query: query.slice(0, 8000), type: "knowledge", query_by: "hybrid", max_results: maxResults, graph_context: true, query_apps: true, mode: "fast" },
    });
    return { ok: response.ok, status: response.status, chunks: response.data?.chunks ?? [], error: response.error };
  }

  async function relations(collection, limit = 5000) {
    const response = await call("/context/relations", { query: { database, collection, type: "knowledge", limit }, timeoutMs: 120000 });
    return { ok: response.ok, status: response.status, triplets: response.data?.relations ?? [], truncated: response.data?.is_truncated ?? false, error: response.error };
  }

  async function drop(collection) {
    return call("/databases/collections", { method: "DELETE", query: { database, collection } });
  }

  return { configured: Boolean(key && database), database, stats, put, mark, read, indexing, search, relations, drop };
}
