import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { recordActivity } from "~/server/api/routers/trustclaw/activity-memory";
import { listInstanceBuckets } from "~/server/api/routers/trustclaw/bucket-service";
import { storeMemory } from "~/server/api/routers/trustclaw/agent/tools/hydra-memory";
import { MemoryLimitError } from "~/server/memory";
import { DEFAULT_MEMORY_BUCKET } from "~/server/api/routers/trustclaw/memory-buckets";
import type { McpPrincipal } from "../principal";
import { resolveBucket, unknownBucketMessage } from "./buckets";
import { saveMemoryShape } from "./save-memory.schema";
import { clip, errorResult, jsonResult } from "./tool-result";

const ACTIVITY_PREVIEW_CHARS = 500;

// Provenance on every item the connector writes, next to its bucket: which
// surface wrote it, through which client, and the user whose token it was.
export function connectorProvenance(
  principal: Pick<McpPrincipal, "userId" | "clientName">,
  at: Date,
): {
  origin: string;
  source: string;
  authorized_by: string;
  authorized_at: string;
} {
  return {
    origin: "mcp_connector",
    source: `mcp:${principal.clientName}`.slice(0, 120),
    authorized_by: principal.userId,
    authorized_at: at.toISOString(),
  };
}

export function registerSaveMemoryTool(
  server: McpServer,
  principal: McpPrincipal,
): void {
  server.registerTool(
    "save_memory",
    {
      title: "Save a memory",
      description:
        "Save a new memory to the user's Claw memory, where their Claw agents will recall it. Use it when the user asks you to remember something. It adds; it never edits or deletes.",
      inputSchema: saveMemoryShape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const buckets = await listInstanceBuckets(principal.instanceId);
        const named = input.bucket?.trim();
        const wanted = named && named.length > 0 ? named : DEFAULT_MEMORY_BUCKET;
        const bucket = resolveBucket(wanted, buckets);
        if (!bucket) return errorResult(unknownBucketMessage(wanted, buckets));

        const now = new Date();
        const id = await storeMemory(principal.instanceId, input.content, bucket.slug, {
          metadata: connectorProvenance(principal, now),
        });
        recordActivity(principal.instanceId, {
          kind: "memory",
          title: `Saved a memory from ${principal.clientName} (MCP connector)`,
          text: `Bucket: ${bucket.label}.\n${clip(input.content, ACTIVITY_PREVIEW_CHARS)}`,
          at: now,
        });
        return jsonResult({ saved: true, id, bucket: bucket.slug });
      } catch (error) {
        if (error instanceof MemoryLimitError) {
          return errorResult(error.message);
        }
        return errorResult(
          `The memory wasn't saved: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    },
  );
}
