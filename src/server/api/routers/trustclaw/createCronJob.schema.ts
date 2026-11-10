import { z } from "zod";
import { ianaTimezone } from "./updateSettings.schema";

export const createCronJobInput = z.object({
  expression: z.string().min(1).max(120),
  prompt: z.string().min(1).max(20_000),
  timezone: ianaTimezone.optional(),
});

export type CreateCronJobInput = z.infer<typeof createCronJobInput>;
