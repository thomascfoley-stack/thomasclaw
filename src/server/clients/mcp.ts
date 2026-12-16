import { tool, jsonSchema, type ToolSet, type ToolResultPart } from "ai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  CallToolResultSchema,
  type ContentBlock,
  type Tool as McpToolDefinition,
} from "@modelcontextprotocol/sdk/types.js";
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
import { publicFetch } from "./public-fetch";
import { PrivateAddressError, WebFetchError } from "./web-fetch";

const CLIENT_INFO = { name: "trustclaw", version: "1.0.0" } as const;
const CONNECT_TIMEOUT_MS = 10_000;
// Long enough for a slow tool (a cloud phone takes minutes to boot), short
// enough that one call ends inside a run segment's 200s budget
// (agent/run-segments.ts) instead of stalling the segment. A progress
// notification from the server restarts the clock.
export const MCP_CALL_TIMEOUT_MS = 180_000;

const IMAGE_NOT_SHOWN =
  "image not shown: this model can't view images returned by tools, so read the screen with a text tool instead";

export type McpToolImage = { mediaType: string; data: string };

// What an MCP tool call hands the agent loop: a record, not MCP's content
// array. Persisted tool parts must be records (agent/step-parts.ts), and the
// raw array was saved as {}, so every later turn and segment saw the result
// as empty. Images stay separate so only models that can view them get them.
export type McpToolOutput = { text: string; images: McpToolImage[] };

const mcpToolOutputSchema = z.object({
  text: z.string(),
  images: z.array(z.object({ mediaType: z.string(), data: z.string() })),
});

export function toMcpToolOutput(content: ContentBlock[]): McpToolOutput {
  const lines: string[] = [];
  const images: McpToolImage[] = [];
  for (const block of content) {
    switch (block.type) {
      case "text":
        lines.push(block.text);
        break;
      case "image":
        images.push({ mediaType: block.mimeType, data: block.data });
        break;
      case "resource":
        lines.push(
          "text" in block.resource
            ? `${block.resource.uri}\n${block.resource.text}`
            : `[${block.resource.uri}: ${block.resource.mimeType ?? "binary"} content not shown]`,
        );
        break;
      case "resource_link":
        lines.push(`[${block.name}: ${block.uri}]`);
        break;
      case "audio":
        lines.push(`[${block.mimeType} audio not shown]`);
        break;
    }
  }
  return { text: lines.join("\n"), images };
}

// Only some providers send a tool result's image parts as images; the
// OpenAI-compatible Chat Completions path (the house models) JSON-stringifies
// them into base64 text. Without `toolResultImages` each image is a note.
export function mcpModelOutput(
  output: object,
  toolResultImages: boolean,
): ToolResultPart["output"] {
  const parsed = mcpToolOutputSchema.safeParse(output);
  // Not an MCP result: a guard's refusal (agent/space-send-check.ts) took
  // its place.
  if (!parsed.success) return { type: "text", value: JSON.stringify(output) };
  const { text, images } = parsed.data;
  if (images.length === 0) return { type: "text", value: text };
  if (!toolResultImages) {
    const notes = images.map((i) => `[${i.mediaType} ${IMAGE_NOT_SHOWN}]`);
    return {
      type: "text",
      value: [text, ...notes].filter(Boolean).join("\n"),
    };
  }
  return {
    type: "content",
    value: [
      ...(text ? [{ type: "text" as const, text }] : []),
      ...images.map((i) => ({
        type: "image-data" as const,
        data: i.data,
        mediaType: i.mediaType,
      })),
    ],
  };
}

// One MCP tool as an agent tool. An MCP `isError` result throws, so the run
// persists it as a failed call instead of a result that reads as success.
export function mcpTool(
  client: Pick<Client, "callTool">,
  serverLabel: string,
  definition: McpToolDefinition,
  toolResultImages: boolean,
) {
  return tool({
    description: definition.description ?? `${serverLabel}: ${definition.name}`,
    inputSchema: jsonSchema(
      (definition.inputSchema as Parameters<typeof jsonSchema>[0]) ?? {
        type: "object",
        properties: {},
      },
    ),
    execute: async (args, { abortSignal }): Promise<McpToolOutput> => {
      const result = await client.callTool(
        {
          name: definition.name,
          arguments: (args ?? {}) as Record<string, unknown>,
        },
        undefined,
        {
          timeout: MCP_CALL_TIMEOUT_MS,
          resetTimeoutOnProgress: true,
          signal: abortSignal,
        },
      );
      // A legacy `toolResult` answer has no content blocks to show.
      const parsed = CallToolResultSchema.safeParse(result);
      const output = toMcpToolOutput(parsed.success ? parsed.data.content : []);
      if (parsed.success && parsed.data.isError) {
        throw new Error(output.text || `${definition.name} failed`);
      }
      return output;
    },
    toModelOutput: ({ output }) => mcpModelOutput(output, toolResultImages),
  });
}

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

// The server answered, but with JSON that isn't MCP or isn't even whole.
function isForeignAnswer(error: unknown): boolean {
  return (
    error instanceof Error && /^(Syntax|\$?Zod)Error$/.test(error.name)
  );
}

// True when the server answered but refused the credentials (or lack of
// them), so trying another transport can't help.
export function isMcpAuthError(error: unknown): boolean {
  const status = httpStatus(error);
  if (status === 401 || status === 403) return true;
  // A host name, stray JSON or an ordinary web page can say "token" too.
  if (error instanceof WebFetchError || isForeignAnswer(error)) return false;
  const message = error instanceof Error ? error.message : "";
  if (/<!doctype|<html/i.test(message)) return false;
  return /unauthori[sz]ed|jwt|token|forbidden|api[ -]?key/i.test(message);
}

// What to tell the person adding a server. Never the server's own reply: it is
// someone else's text, often a whole web page.
export function describeMcpFailure(
  error: unknown,
  sentCredentials: boolean,
): string {
  if (error instanceof PrivateAddressError) {
    return "That address is on a private network. Use a server that's on the public internet.";
  }
  if (isMcpAuthError(error)) {
    return sentCredentials
      ? "This server didn't accept your token or headers. Check them and try again."
      : "This server needs a token. Add it below and try again.";
  }
  const status = httpStatus(error) ?? 500;
  if (isForeignAnswer(error) || (status < 500 && status !== 429)) {
    return "That address isn't an MCP server. Check the URL and try again.";
  }
  return "Couldn't reach that server. Check the URL and try again.";
}

// Connect over Streamable HTTP, falling back to the older SSE transport for
// servers that only speak that (they answer the POST with 4xx or no JSON-RPC
// body). Auth failures are not retried. Caller must close(). Also used by the
// SDR, which calls a fixed list of Monaco tools by name (server/sdr/transport.ts).
export async function connectMcpClient(
  url: string,
  headers: McpHeaders,
): Promise<Client> {
  const target = new URL(url);
  const requestInit: RequestInit = { headers };

  const client = new Client(CLIENT_INFO);
  try {
    const transport = new StreamableHTTPClientTransport(target, {
      requestInit,
      fetch: publicFetch,
    });
    await withTimeout(
      client.connect(transport),
      CONNECT_TIMEOUT_MS,
      "MCP connect",
    );
    return client;
  } catch (error) {
    await client.close().catch(() => undefined);
    if (isMcpAuthError(error) || error instanceof PrivateAddressError) {
      throw error;
    }

    const fallback = new Client(CLIENT_INFO);
    try {
      const transport = new SSEClientTransport(target, {
        requestInit,
        fetch: publicFetch,
      });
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
    client = await connectMcpClient(url, headers);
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
// `toolResultImages`: the run's model can view images inside tool results
// (agent/resolve-model.ts acceptsToolResultImages).
export async function loadMcpTools(
  instanceId: string,
  options: { toolResultImages: boolean },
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
        client = await connectMcpClient(url, headers);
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
          tools[name] = mcpTool(
            client,
            server.label,
            t,
            options.toolResultImages,
          );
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
