import { z } from "zod";

export const addKnowledgeUrlInput = z.object({
  url: z.string().trim().url("Enter a full link, including https://").max(2048),
  bucket: z.string().max(40).optional(),
  syncDaily: z.boolean().default(false),
});

export type AddKnowledgeUrlInput = z.infer<typeof addKnowledgeUrlInput>;
