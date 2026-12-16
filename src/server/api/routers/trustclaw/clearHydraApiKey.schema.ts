import { z } from "zod";

export const clearHydraApiKeyInput = z
  .object({
    // The copy of their memory in their own HydraDB goes too.
    deleteCopy: z.boolean(),
  })
  // A page that was open before there was a copy sends nothing.
  .default({ deleteCopy: false });

export type ClearHydraApiKeyInput = z.infer<typeof clearHydraApiKeyInput>;
