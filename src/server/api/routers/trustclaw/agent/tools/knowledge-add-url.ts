import { zodSchema } from "ai";
import type { Tool } from "ai";
import { ingestUrl } from "../../knowledge-service";
import { failureReason } from "./failure";
import {
  knowledgeAddUrlSchema,
  type KnowledgeAddUrlInput,
} from "./knowledge-add-url.schema";

type KnowledgeAddUrlResult =
  | {
      ok: true;
      id: string;
      title: string;
      bucket: string;
      status: string;
      keepInSync: boolean;
      // What the user should know about it, e.g. that only a part was kept.
      note?: string;
    }
  | { ok: false; error: string };

export function createKnowledgeAddUrlTool(
  instanceId: string,
): Tool<KnowledgeAddUrlInput, KnowledgeAddUrlResult> {
  return {
    description:
      "Fetch a public web page or PDF link and save it into the user's knowledge base (optionally re-fetched daily). Use when the user asks you to learn from, ingest, or keep track of a link. Only claim it was saved if ok is true.",
    inputSchema: zodSchema(knowledgeAddUrlSchema),
    execute: async ({ url, bucket, keepInSync }) => {
      try {
        const source = await ingestUrl({
          instanceId,
          bucketSlug: bucket,
          url,
          syncDaily: keepInSync ?? false,
        });
        return {
          ok: true,
          id: source.id,
          title: source.title,
          bucket: source.bucketSlug,
          status: source.status,
          keepInSync: source.syncDaily,
          ...(source.error ? { note: source.error } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(
          `[knowledge_add_url] instance=${instanceId} failed:`,
          message,
        );
        return {
          ok: false,
          error: failureReason(err, "That link couldn't be saved just now."),
        };
      }
    },
  };
}
