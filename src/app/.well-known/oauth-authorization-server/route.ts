import { metadataResponse, preflight } from "~/server/mcp/http";
import {
  authorizationServerMetadata,
  originFromHeaders,
} from "~/server/mcp/oauth-policy";

// RFC 8414 authorization server metadata for the MCP connector's OAuth.
export const dynamic = "force-dynamic";

export function GET(req: Request): Response {
  const origin = originFromHeaders(req.headers) ?? new URL(req.url).origin;
  return metadataResponse(authorizationServerMetadata(origin));
}

export function OPTIONS(): Response {
  return preflight("GET, OPTIONS");
}
