import { z } from "zod";

export const sortingConsentView = z.object({
  currentModel: z.string(),
  granted: z
    .object({ at: z.string().datetime(), model: z.string() })
    .nullable(),
  // Bound to a model id: a change in Settings turns sorting off until the
  // user allows the new model.
  active: z.boolean(),
});
export type SortingConsentView = z.infer<typeof sortingConsentView>;

export const grantSortingConsentInput = z.object({
  model: z.string().trim().min(1).max(200),
  agree: z.literal(true),
});
export type GrantSortingConsentInput = z.infer<typeof grantSortingConsentInput>;
