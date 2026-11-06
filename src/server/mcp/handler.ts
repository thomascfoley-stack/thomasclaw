import "server-only";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { MCP_PATH, originFromHeaders } from "./oauth-policy";
import { preflight, withCors } from "./http";
import { resolveMcpPrincipal, type PrincipalResult } from "./principal";
import { createMcpServer } from "./server";

const METHODS = "POST, GET, DELETE, OPTIONS";

function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, "")}"`;
}

// 401/403 with the RFC 9728 pointer. Claude reads resource_metadata from the
// WWW-Authenticate header of a 401 (never a 200) to start OAuth.
export function authFailure(
  result: Extract<PrincipalResult, { ok: false }>,
  origin: string,
): Response {
  const metadata = `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`;
  const parts = [
    ...(result.error
      ? [`error=${quoted(result.error)}`, `error_description=${quoted(result.description)}`]
      : []),
    `resource_metadata=${quoted(metadata)}`,
  ];
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32001, message: result.description },
      id: null,
    },
    {
      status: result.status,
      headers: { "WWW-Authenticate": `Bearer ${parts.join(", ")}` },
    },
  );
}

// The connector's Streamable HTTP endpoint, stateless: every POST carries its
// own bearer token, gets a fresh server bound to that token's user, and is
// answered with JSON (no SSE), which suits a serverless function. There is no
// session, so GET (a server-initiated stream) and DELETE (end session) are 405.
export async function handleMcpRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return preflight(METHODS);
  const origin = originFromHeaders(req.headers) ?? new URL(req.url).origin;

  const result = await resolveMcpPrincipal(req.headers.get("authorization"));
  if (!result.ok) return withCors(authFailure(result, origin), METHODS);

  if (req.method !== "POST") {
    return withCors(
      new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } }),
      METHODS,
    );
  }

  const server = createMcpServer(result.principal);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    return withCors(response, METHODS);
  } finally {
    await server.close();
  }
}
