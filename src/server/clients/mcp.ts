import { tool, jsonSchema, type ToolSet } from "ai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  SSEClientTransport,
  SseError,
} from "@modelcontextprotocol/sdk/client/sse.js";
import { z } from "zod";
import { db } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";

const CLIENT_INFO = { name: "trustclaw", version: "1.0.0" } as const;
const CONNECT_TIMEOUT_MS = 10_000;

export type McpHeaders = Record<string, string>;

const mcpHeadersSchema = z.record(z.string(), z.string());

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(
        () => reject(new Error(`${label} timed out after ${ms}ms`)),
        ms,
      ),
    ),
  ]);
}

// Build the header map a server gets on every request from the form's bearer
// token and `Name: value` lines. An explicit Authorization line wins over the
// token field so a user can send a non-Bearer scheme.
export function buildMcpHeaders(input: {
  authToken?: string;
  headerLines?: string;
}): McpHeaders {
  const headers: McpHeaders = {};
  const token = input.authToken?.trim();
  if (token) {
    headers.Authorization = /^(bearer|basic)\s+/i.test(token)
      ? token
      : `Bearer ${token}`;
  }
  for (const raw of (input.headerLines ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (name && value) headers[name] = value;
  }
  return headers;
}

// Headers are stored as one encrypted JSON string; null means "none".
export function encodeMcpHeaders(headers: McpHeaders): string | null {
  return Object.keys(headers).length > 0
    ? encryptSecret(JSON.stringify(headers))
    : null;
}

export function decodeMcpHeaders(stored: string | null): McpHeaders {
  if (!stored) return {};
  const parsed = mcpHeadersSchema.safeParse(
    JSON.parse(decryptSecret(stored)) as unknown,
  );
  return parsed.success ? parsed.data : {};
}

function httpStatus(error: unknown): number | undefined {
  if (error instanceof StreamableHTTPError || error instanceof SseError) {
    return error.code;
  }
  return undefined;
}

// True when the server answered but refused the credentials (or lack of
// them), so trying another transport can't help.
export function isMcpAuthError(error: unknown): boolean {
  const status = httpStatus(error);
  if (status === 401 || status === 403) return true;
  const message = error instanceof Error ? error.message : "";
  return /unauthori[sz]ed|jwt|token|forbidden|api[ -]?key/i.test(message);
}

// Connect over Streamable HTTP, falling back to the older SSE transport for
// servers that only speak that (they answer the POST with 4xx or no JSON-RPC
// body). Auth failures are not retried. Caller must close().
async function connect(url: string, headers: McpHeaders): Promise<Client> {
  const target = new URL(url);
  const requestInit: RequestInit = { headers };

  const client = new Client(CLIENT_INFO);
  try {
    const transport = new StreamableHTTPClientTransport(target, {
      requestInit,
    });
    await withTimeout(
      client.connect(transport),
      CONNECT_TIMEOUT_MS,
      "MCP connect",
    );
    return client;
  } catch (error) {
    await client.close().catch(() => undefined);
    if (isMcpAuthError(error)) throw error;

    const fallback = new Client(CLIENT_INFO);
    try {
      const transport = new SSEClientTransport(target, { requestInit });
      await withTimeout(
        fallback.connect(transport),
        CONNECT_TIMEOUT_MS,
        "MCP connect (SSE)",
      );
      return fallback;
    } catch (sseError) {
      await fallback.close().catch(() => undefined);
      // The Streamable HTTP failure is the one worth showing unless the SSE
      // attempt reached the server and was refused on auth.
      throw isMcpAuthError(sseError) ? sseError : error;
    }
  }
}

// Namespace a tool name with its server label so different MCP servers can't
// collide, and keep it within the [a-z0-9_] tool-name charset.
function sanitizeToolName(label: string, name: string): string {
  const base = `${label}_${name}`
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return base.slice(0, 60) || "mcp_tool";
}

// Validate a server by connecting + listing its tools. Returns the tool count;
// throws on failure. Used by the add-server procedure for early feedback.
export async function validateMcpServer(
  url: string,
  headers: McpHeaders = {},
): Promise<number> {
  let client: Client | null = null;
  try {
    client = await connect(url, headers);
    const { tools } = await withTimeout(
      client.listTools(),
      CONNECT_TIMEOUT_MS,
      "MCP listTools",
    );
    return tools.length;
  } finally {
    if (client) await client.close().catch(() => undefined);
  }
}

// Load all of an instance's MCP servers' tools for one agent run. Clients stay
// open for the run; the returned close() tears them down (call it in onFinish).
// A failing/unreachable server is logged and skipped - never kills the run.
export async function loadMcpTools(
  instanceId: string,
): Promise<{ tools: ToolSet; close: () => Promise<void> }> {
  const servers = await db.mcpServer.findMany({
    where: { instanceId },
    select: { id: true, label: true, url: true, headers: true },
  });

  const tools: ToolSet = {};
  const clients: Client[] = [];

  await Promise.all(
    servers.map(async (server) => {
      let url: string;
      let headers: McpHeaders;
      try {
        url = decryptSecret(server.url);
        headers = decodeMcpHeaders(server.headers);
      } catch {
        return;
      }

      let client: Client;
      try {
        client = await connect(url, headers);
      } catch (error) {
        console.error(
          `[mcp] connect failed for "${server.label}":`,
          error instanceof Error ? error.message : error,
        );
        return;
      }

      try {
        const { tools: mcpTools } = await withTimeout(
          client.listTools(),
          CONNECT_TIMEOUT_MS,
          "MCP listTools",
        );
        clients.push(client);
        for (const t of mcpTools) {
          const name = sanitizeToolName(server.label, t.name);
          tools[name] = tool({
            description: t.description ?? `${server.label}: ${t.name}`,
            inputSchema: jsonSchema(
              (t.inputSchema as Parameters<typeof jsonSchema>[0]) ?? {
                type: "object",
                properties: {},
              },
            ),
            execute: async (args) => {
              const result = await client.callTool({
                name: t.name,
                arguments: (args ?? {}) as Record<string, unknown>,
              });
              return result.content;
            },
          });
        }
      } catch (error) {
        console.error(
          `[mcp] listTools failed for "${server.label}":`,
          error instanceof Error ? error.message : error,
        );
        await client.close().catch(() => undefined);
      }
    }),
  );

  return {
    tools,
    close: async () => {
      await Promise.allSettled(clients.map((c) => c.close()));
    },
  };
}
