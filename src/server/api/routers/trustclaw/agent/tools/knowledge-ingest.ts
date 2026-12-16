import { zodSchema } from "ai";
import type { Tool } from "ai";
import { ingestAppContent } from "../../knowledge-service";
import { failureReason } from "./failure";
import {
  knowledgeIngestSchema,
  type KnowledgeIngestInput,
} from "./knowledge-ingest.schema";

type KnowledgeIngestResult =
  | {
      ok: true;
      id: string;
      title: string;
      bucket: string;
      status: string;
      // What the user should know about it, e.g. that only a part was kept.
      note?: string;
    }
  | { ok: false; error: string };

// Persists app content the agent already fetched (through its Composio tools)
// into the user's knowledge, tracked in their bucket list. This is how "point
// the bot at an app" works without a bespoke connector per app.
export function createKnowledgeIngestTool(
  instanceId: string,
): Tool<KnowledgeIngestInput, KnowledgeIngestResult> {
  return {
    description:
      "Save content you retrieved from a connected app (Notion, Google Drive, Gmail, GitHub, Slack...) into the user's knowledge base so it stays searchable later. First read the item with the app's own tools, then pass its full text here. Only claim it was saved if ok is true.",
    inputSchema: zodSchema(knowledgeIngestSchema),
    execute: async (input) => {
      try {
        const source = await ingestAppContent({
          instanceId,
          bucketSlug: input.bucket,
          title: input.title,
          content: input.content,
          sourceKey: input.sourceKey,
          appType: input.appType,
          sourceUrl: input.sourceUrl,
        });
        return {
          ok: true,
          id: source.id,
          title: source.title,
          bucket: source.bucketSlug,
          status: source.status,
          ...(source.error ? { note: source.error } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(
          `[knowledge_ingest] instance=${instanceId} failed:`,
          message,
        );
        return {
          ok: false,
          error: failureReason(err, "That couldn't be saved just now."),
        };
      }
    },
  };
}
