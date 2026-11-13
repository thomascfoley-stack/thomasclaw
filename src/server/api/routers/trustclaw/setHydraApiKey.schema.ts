import { z } from "zod";

export const setHydraApiKeyInput = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1, "Enter your HydraDB API key")
    .max(512, "API key looks too long"),
  database: z
    .string()
    .trim()
    .min(1, "Enter the database name")
    .max(128, "Database name looks too long"),
});

export type SetHydraApiKeyInput = z.infer<typeof setHydraApiKeyInput>;
