import { z } from "zod";

// A key string sets it, null clears it, omitted leaves it.
const key = z.string().trim().min(10).max(500).nullable().optional();

export const setKeysInput = z
  .object({ monacoApiKey: key, linearApiKey: key })
  .refine((v) => v.monacoApiKey !== undefined || v.linearApiKey !== undefined, {
    message: "Nothing to change",
  });

export type SetKeysInput = z.infer<typeof setKeysInput>;
