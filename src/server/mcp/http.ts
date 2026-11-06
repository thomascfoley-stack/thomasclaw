// CORS and JSON helpers for the connector's public endpoints. Everything is
// bearer-token or unauthenticated (no cookies), so a wildcard origin is safe
// and lets browser clients like the MCP Inspector connect.

const ALLOW_HEADERS =
  "Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID";
const EXPOSE_HEADERS = "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version";

export function corsHeaders(methods: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": ALLOW_HEADERS,
    "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    "Access-Control-Max-Age": "86400",
  };
}

export function preflight(methods: string): Response {
  return new Response(null, { status: 204, headers: corsHeaders(methods) });
}

export function withCors(response: Response, methods: string): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(methods))) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function metadataResponse(
  body: Record<string, string | string[]>,
): Response {
  return Response.json(body, {
    headers: {
      ...corsHeaders("GET, OPTIONS"),
      "Cache-Control": "public, max-age=300",
    },
  });
}
