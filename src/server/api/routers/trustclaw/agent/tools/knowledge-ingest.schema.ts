import { z } from "zod";

export const knowledgeIngestSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(300)
    .describe("Human-readable title, e.g. the document or page name"),
  content: z
    .string()
    .min(1)
    .describe(
      "The full text you retrieved from the app (not a summary unless the user asked for one)",
    ),
  sourceKey: z
    .string()
    .min(1)
    .max(500)
    .describe(
      "A stable identifier for this item in its app - the page/file/thread id or its URL. Re-ingesting with the same key replaces the old copy.",
    ),
  appType: z
    .string()
    .min(1)
    .max(40)
    .describe(
      "Where it came from, lowercase, e.g. notion, googledrive, gmail, github, slack",
    ),
  sourceUrl: z
    .string()
    .url()
    .optional()
    .describe("Link back to the item, if it has one"),
  bucket: z
    .string()
    .max(40)
    .optional()
    .describe(
      "Bucket slug to file it under (e.g. product, sales). Defaults to general.",
    ),
});

export type KnowledgeIngestInput = z.infer<typeof knowledgeIngestSchema>;
