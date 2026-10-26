import { z } from "zod";

export const addRepInput = z.object({
  linkedinUrl: z
    .string()
    .trim()
    .url("Enter a LinkedIn profile URL")
    .max(300)
    .refine((u) => /^https:\/\/(www\.)?linkedin\.com\/in\//i.test(u), {
      message: "Use a profile URL like https://www.linkedin.com/in/<name>",
    }),
  // Validated against the competitor table by the procedure.
  competitorSlug: z
    .string()
    .regex(/^[a-z0-9-]{1,64}$/, "Pick a competitor"),
  name: z.string().trim().max(120).optional(),
  title: z.string().trim().max(200).optional(),
});

export type AddRepInput = z.infer<typeof addRepInput>;
