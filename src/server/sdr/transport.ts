import "server-only";

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { connectMcpClient, toMcpToolOutput } from "~/server/clients/mcp";
import { SDR_TIMING, type SdrMonacoTool } from "./config";
import type { LinearCaller } from "./linear";
import type { MonacoCaller } from "./monaco";
import { jsonValueSchema, type JsonValue } from "./types";

// The wire for the SDR's two integrations. Keys come from SdrSettings
// (enc:v1) and live only in these closures for the length of one run.

export class MonacoToolError extends Error {
  constructor(tool: string, detail: string) {
    super(`Monaco ${tool} failed: ${detail.slice(0, 300)}`);
    this.name = "MonacoToolError";
  }
}

export class LinearApiError extends Error {
  constructor(detail: string) {
    super(`Linear API: ${detail.slice(0, 300)}`);
    this.name = "LinearApiError";
  }
}

function parseJsonText(text: string): JsonValue | null {
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// One MCP connection per run; tools are called by name, never listed or
// handed to a model.
export async function openMonaco(a: {
  url: string;
  apiKey: string;
}): Promise<{ caller: MonacoCaller; close: () => Promise<void> }> {
  const client: Client = await connectMcpClient(a.url, {
    Authorization: `Bearer ${a.apiKey}`,
  });
  const caller: MonacoCaller = async (tool: SdrMonacoTool, args) => {
    const result = await client.callTool(
      { name: tool, arguments: args },
      undefined,
      { timeout: SDR_TIMING.monacoCallTimeoutMs },
    );
    const parsed = CallToolResultSchema.safeParse(result);
    if (!parsed.success) throw new MonacoToolError(tool, "no content");
    const { text } = toMcpToolOutput(parsed.data.content);
    if (parsed.data.isError) throw new MonacoToolError(tool, text || "error");
    const json = parseJsonText(text);
    if (json === null) throw new MonacoToolError(tool, "response was not JSON");
    return json;
  };
  return {
    caller,
    close: async () => {
      await client.close().catch(() => undefined);
    },
  };
}

const LINEAR_URL = "https://api.linear.app/graphql";

export function linearCaller(apiKey: string): LinearCaller {
  return async (query, variables) => {
    const res = await fetch(LINEAR_URL, {
      method: "POST",
      headers: {
        // Personal API keys go bare; OAuth tokens carry their own scheme.
        Authorization: /^bearer\s/i.test(apiKey) ? apiKey : apiKey.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(SDR_TIMING.linearCallTimeoutMs),
    });
    const text = await res.text();
    const json = parseJsonText(text);
    if (!res.ok) {
      throw new LinearApiError(`${res.status} ${firstGraphqlError(json) ?? ""}`);
    }
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      throw new LinearApiError("response was not JSON");
    }
    const err = firstGraphqlError(json);
    if (err) throw new LinearApiError(err);
    const data = json.data;
    if (data === undefined || data === null) throw new LinearApiError("no data");
    return data;
  };
}

function firstGraphqlError(json: JsonValue | null): string | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const errors = json.errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const first = errors[0];
  if (first && typeof first === "object" && !Array.isArray(first)) {
    const message = first.message;
    if (typeof message === "string") return message;
  }
  return "GraphQL error";
}
