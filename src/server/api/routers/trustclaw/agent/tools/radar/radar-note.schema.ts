import { z } from "zod";

export const radarNoteSchema = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  text: z
    .string()
    .min(1)
    .max(500)
    .describe("An observation about the account worth keeping in its history"),
});

export type RadarNoteInput = z.infer<typeof radarNoteSchema>;
