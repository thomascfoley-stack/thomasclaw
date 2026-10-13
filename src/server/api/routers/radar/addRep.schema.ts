import { z } from "zod";
import { RADAR_COMPETITORS } from "~/server/radar/config";

const COMPETITOR_SLUGS: ReadonlySet<string> = new Set(
  RADAR_COMPETITORS.map((c) => c.slug),
);

export const addRepInput = z.object({
  linkedinUrl: z
    .string()
    .trim()
    .url("Enter a LinkedIn profile URL")
    .max(300)
    .refine((u) => /^https:\/\/(www\.)?linkedin\.com\/in\//i.test(u), {
      message: "Use a profile URL like https://www.linkedin.com/in/<name>",
    }),
  competitorSlug: z.string().refine((s) => COMPETITOR_SLUGS.has(s), {
    message: "Pick a competitor",
  }),
  name: z.string().trim().max(120).optional(),
  title: z.string().trim().max(200).optional(),
});

export type AddRepInput = z.infer<typeof addRepInput>;
