import { z } from "zod";

export const deleteInstanceInput = z
  .object({
    // The copy of their memory in their own HydraDB goes too.
    deleteCopy: z.boolean(),
  })
  .default({ deleteCopy: false });

export type DeleteInstanceInput = z.infer<typeof deleteInstanceInput>;
