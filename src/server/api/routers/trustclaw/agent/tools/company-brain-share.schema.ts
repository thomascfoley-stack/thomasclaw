import { z } from "zod";
import { SHARE_TEXT_MAX, SHARE_TITLE_MAX } from "~/server/office/spaces/limits";

export const companyBrainShareSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(SHARE_TITLE_MAX)
    .describe("A short title teammates will see in search results"),
  text: z
    .string()
    .trim()
    .min(1)
    .max(SHARE_TEXT_MAX)
    .describe(
      "What to share, written so a teammate understands it without this conversation",
    ),
});

export type CompanyBrainShareInput = z.infer<typeof companyBrainShareSchema>;
