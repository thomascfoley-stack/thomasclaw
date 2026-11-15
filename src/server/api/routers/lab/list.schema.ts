import { z } from "zod";

export const listLabComparisonsInput = z.object({
  limit: z.number().int().min(1).max(50).default(30),
  cursor: z.string().max(100).nullish(),
  outcome: z.enum(["graph_more", "vector_more", "different", "same"]).nullish(),
});
export type ListLabComparisonsInput = z.infer<typeof listLabComparisonsInput>;
