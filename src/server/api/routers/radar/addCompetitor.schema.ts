import { z } from "zod";
import {
  COMPETITOR_ALIASES_MAX,
  COMPETITOR_NAME_MAX,
  COMPETITOR_NOTES_MAX,
} from "~/server/radar/competitors";

export const competitorUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine((u) => /^(https?:\/\/)?(www\.)?linkedin\.com\/company\/[^/?#]+/i.test(u), {
    message: "Use a company page URL like https://www.linkedin.com/company/<name>",
  });

export const competitorAliasesSchema = z
  .array(z.string().trim().max(60))
  .max(COMPETITOR_ALIASES_MAX);

export const addCompetitorInput = z.object({
  linkedinUrl: competitorUrlSchema,
  name: z.string().trim().max(COMPETITOR_NAME_MAX).optional(),
  aliases: competitorAliasesSchema.default([]),
  notes: z.string().trim().max(COMPETITOR_NOTES_MAX).optional(),
  categoryIds: z.array(z.string().min(1)).max(20).default([]),
  // Start a roster scan scoped to the new competitor right away (default).
  refreshRoster: z.boolean().default(true),
});

export type AddCompetitorInput = z.infer<typeof addCompetitorInput>;
