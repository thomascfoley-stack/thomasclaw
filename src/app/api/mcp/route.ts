import { handleMcpRequest } from "~/server/mcp/handler";

// The MCP connector (claude.ai Settings -> Connectors -> Add custom
// connector): Streamable HTTP, OAuth bearer tokens, see src/server/mcp/.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Tool calls are single HydraDB round trips; keep well inside Hobby's 300s.
export const maxDuration = 60;

export const POST = handleMcpRequest;
export const GET = handleMcpRequest;
export const DELETE = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
