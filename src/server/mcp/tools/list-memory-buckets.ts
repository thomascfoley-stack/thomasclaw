import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listInstanceBuckets } from "~/server/api/routers/trustclaw/bucket-service";
import type { McpPrincipal } from "../principal";
import { errorResult, jsonResult } from "./tool-result";

export function registerListMemoryBucketsTool(
  server: McpServer,
  principal: McpPrincipal,
): void {
  server.registerTool(
    "list_memory_buckets",
    {
      title: "List memory buckets",
      description:
        "List the user's memory buckets (slug, name, what belongs there). Use a slug with search_memories or save_memory.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const buckets = await listInstanceBuckets(principal.instanceId);
        return jsonResult({
          buckets: buckets.map((b) => ({
            slug: b.slug,
            name: b.label,
            description: b.description,
          })),
        });
      } catch (error) {
        return errorResult(
          `Couldn't list buckets: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    },
  );
}
