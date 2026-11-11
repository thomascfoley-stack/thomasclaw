import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { isWriteTool } from "~/server/api/routers/trustclaw/agent/space-send-check";
import {
  collectToolSlugs,
  isReadSlug,
} from "~/server/api/routers/trustclaw/agent/tool-slugs";

const EXECUTE_SUFFIX = "MULTI_EXECUTE_TOOL";

interface StoredPart {
  type?: string;
  toolName?: string;
  input?: object;
}

function toolNameOf(part: StoredPart): string | null {
  if (part.type === "dynamic-tool" && typeof part.toolName === "string") {
    return part.toolName;
  }
  if (typeof part.type === "string" && part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return null;
}

// Whether a stored message's parts include a tool call that may have
// changed something outside the run: one of our write tools, an MCP tool,
// or a Composio batch with any write slug. A call counts whatever its
// state: an interrupted send may still have gone out.
export function partsMayHaveChanged(content: Prisma.JsonValue): boolean {
  if (!Array.isArray(content)) return false;
  for (const raw of content as StoredPart[]) {
    if (!raw || typeof raw !== "object") continue;
    const name = toolNameOf(raw);
    if (!name) continue;
    if (name.toUpperCase().endsWith(EXECUTE_SUFFIX)) {
      const slugs =
        raw.input && typeof raw.input === "object"
          ? collectToolSlugs(raw.input)
          : [];
      if (slugs.length === 0 || slugs.some((slug) => !isReadSlug(slug))) {
        return true;
      }
      continue;
    }
    if (isWriteTool(name)) return true;
  }
  return false;
}

// Whether the run that just failed may already have sent or changed
// something, read from the replies it stored in the job's thread. Repeating
// such a run would send it again, so it must not be retried. Fails closed:
// if the thread can't be read, the run counts as having changed something.
export async function runMayHaveChanged(p: {
  conversationId: string;
  instanceId: string;
  since: Date;
}): Promise<boolean> {
  try {
    const replies = await db.message.findMany({
      where: {
        conversationId: p.conversationId,
        instanceId: p.instanceId,
        role: "assistant",
        createdAt: { gte: p.since },
      },
      select: { content: true },
    });
    return replies.some((reply) => partsMayHaveChanged(reply.content));
  } catch {
    return true;
  }
}
