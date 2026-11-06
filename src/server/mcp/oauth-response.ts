import { z } from "zod";
import { withCors } from "./http";

const MCP_OAUTH_PREFIX = "/api/auth/mcp/";

const oauthErrorBody = z.object({
  error: z.string(),
  error_description: z.string().optional(),
});

export function isMcpOAuthPath(request: Request): boolean {
  return new URL(request.url).pathname.startsWith(MCP_OAUTH_PREFIX);
}

// What the connector's registration and token endpoints send back: CORS for
// browser clients (bearer flows, never cookies), and a dead code or refresh
// token as 400 invalid_grant (RFC 6749 section 5.2). Better Auth answers those
// with 401, which clients read as a bad client rather than "sign in again".
export async function mcpOAuthResponse(
  request: Request,
  response: Response,
): Promise<Response> {
  if (!isMcpOAuthPath(request)) return response;
  if (response.status === 401) {
    const body = oauthErrorBody.safeParse(
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    if (body.success && body.data.error === "invalid_grant") {
      return withCors(
        Response.json(body.data, {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }),
        "POST, OPTIONS",
      );
    }
  }
  return withCors(response, "POST, OPTIONS");
}
