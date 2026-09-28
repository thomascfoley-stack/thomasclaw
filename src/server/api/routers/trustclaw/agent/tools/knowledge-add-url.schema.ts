import { z } from "zod";

export const knowledgeAddUrlSchema = z.object({
  url: z.string().url().describe("The public web page or PDF link to ingest"),
  bucket: z
    .string()
    .max(40)
    .optional()
    .describe(
      "Bucket slug to file it under (e.g. product, sales). Defaults to general.",
    ),
  keepInSync: z
    .boolean()
    .optional()
    .describe("Re-fetch the page daily so the knowledge stays current"),
});

export type KnowledgeAddUrlInput = z.infer<typeof knowledgeAddUrlSchema>;
