import { z } from "zod";

export const hydraRememberSchema = z.object({
  memories: z
    .array(z.string().min(1).max(8000))
    .min(1)
    .max(25)
    .describe(
      "One or more standalone facts, preferences or observations to store in HydraDB as memories",
    ),
});

export type HydraRememberInput = z.infer<typeof hydraRememberSchema>;
