import { z } from "zod";
import { RADAR_HYDRA_ENTITIES } from "~/server/radar/hydra-documents";

export const radarSearchSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe(
      "What to look for in Radar's memory: an account, a person, a competitor, a rep, a topic from a post, or what the team did",
    ),
  entity: z
    .enum(RADAR_HYDRA_ENTITIES)
    .optional()
    .describe(
      'Limit to one kind of record: "company" (accounts), "person" (post authors), "rep" (competitor reps), "signal" (engagements with post text), "ceo_lead", "action" (notes, drafts, sends), "rep_event", "scan", "competitor"',
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe("How many chunks to return (default 8)"),
});

export type RadarSearchInput = z.infer<typeof radarSearchSchema>;
