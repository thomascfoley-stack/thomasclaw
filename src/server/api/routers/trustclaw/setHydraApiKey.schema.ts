import { z } from "zod";

export const setHydraApiKeyInput = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1, "Enter your HydraDB API key")
    .max(512, "API key looks too long")
    // Anything else can't be sent, and the error would have the key in it.
    .regex(/^[\x21-\x7e]+$/, "That doesn't look like an API key"),
  database: z
    .string()
    .trim()
    .min(1, "Enter the database name")
    .max(128, "Database name looks too long"),
  // The card said that their memory is copied there. One from before this
  // existed doesn't send it, and then nothing is copied.
  copyMemory: z.boolean().optional(),
  // About the copy of their memory in the database that this one replaces.
  deleteOldCopy: z.boolean().optional(),
});

export type SetHydraApiKeyInput = z.infer<typeof setHydraApiKeyInput>;
