import { z } from "zod";

export const radarAddCompetitorSchema = z.object({
  competitorId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional()
    .describe(
      "Update this tracked competitor (from radar_competitors) instead of adding one",
    ),
  linkedinCompanyUrl: z
    .string()
    .max(300)
    .optional()
    .describe(
      "The competitor's LinkedIn company page, like https://www.linkedin.com/company/pinecone-io. Required when adding.",
    ),
  name: z.string().max(80).optional().describe("Display name"),
  aliases: z
    .array(z.string().max(60))
    .max(12)
    .optional()
    .describe("Other names the company goes by (product names, old names)"),
  categories: z
    .array(z.string().max(40))
    .max(20)
    .optional()
    .describe(
      'Category labels such as "Memory Company" or "Graph Database". Existing labels are reused; new ones are created. Replaces the competitor\'s categories.',
    ),
  notes: z.string().max(1000).optional(),
});

export type RadarAddCompetitorInput = z.infer<typeof radarAddCompetitorSchema>;
