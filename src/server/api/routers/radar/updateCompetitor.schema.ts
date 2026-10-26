import { z } from "zod";
import {
  COMPETITOR_NAME_MAX,
  COMPETITOR_NOTES_MAX,
} from "~/server/radar/competitors";
import { competitorAliasesSchema } from "./addCompetitor.schema";

export const updateCompetitorInput = z.object({
  competitorId: z.string().min(1),
  name: z.string().trim().min(1, "Enter a name").max(COMPETITOR_NAME_MAX),
  aliases: competitorAliasesSchema,
  notes: z.string().trim().max(COMPETITOR_NOTES_MAX),
  categoryIds: z.array(z.string().min(1)).max(20),
});

export type UpdateCompetitorInput = z.infer<typeof updateCompetitorInput>;
