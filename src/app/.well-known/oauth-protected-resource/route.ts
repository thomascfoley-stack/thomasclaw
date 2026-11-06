import { metadataResponse, preflight } from "~/server/mcp/http";
import {
  originFromHeaders,
  protectedResourceMetadata,
} from "~/server/mcp/oauth-policy";

// RFC 9728 protected resource metadata for the MCP endpoint (/api/mcp).
export const dynamic = "force-dynamic";

export function GET(req: Request): Response {
  const origin = originFromHeaders(req.headers) ?? new URL(req.url).origin;
  return metadataResponse(protectedResourceMetadata(origin));
}

export function OPTIONS(): Response {
  return preflight("GET, OPTIONS");
}
