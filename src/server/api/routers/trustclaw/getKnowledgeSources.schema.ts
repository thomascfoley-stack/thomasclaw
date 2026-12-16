import { z } from "zod";

// How many are shown at first, and how many more each time.
export const KNOWLEDGE_PAGE = 200;

export const getKnowledgeSourcesInput = z
  .object({ limit: z.number().int().min(1).max(100_000) })
  .default({ limit: KNOWLEDGE_PAGE });
