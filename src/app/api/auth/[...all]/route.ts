import { auth } from "~/server/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { preflight } from "~/server/mcp/http";
import { isMcpOAuthPath, mcpOAuthResponse } from "~/server/mcp/oauth-response";
import { withoutAuthTokenHeader } from "./strip-auth-token";

// Account creation is gated by the email allowlist (domain + explicit address)
// in src/server/auth.ts's user.create.before hook, which covers both password
// and Google sign-up. There is no invite code.
const handlers = toNextJsHandler(auth);

export const GET = withoutAuthTokenHeader(handlers.GET);
const post = withoutAuthTokenHeader(handlers.POST);

export async function POST(request: Request): Promise<Response> {
  return mcpOAuthResponse(request, await post(request));
}

// CORS preflight for the MCP connector's public OAuth endpoints (client
// registration and token), which browser clients like the MCP Inspector call
// cross-origin. Every other path keeps Next's default (no CORS).
export function OPTIONS(request: Request): Response {
  if (isMcpOAuthPath(request)) return preflight("POST, OPTIONS");
  return new Response(null, {
    status: 204,
    headers: { Allow: "GET, POST, OPTIONS" },
  });
}
