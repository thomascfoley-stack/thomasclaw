import { z } from "zod";

export const setCompanyShareInput = z.object({
  sourceId: z.string().trim().min(1),
  share: z.boolean(),
});
export type SetCompanyShareInput = z.infer<typeof setCompanyShareInput>;

export const setCompanyShareOutput = z.object({
  shared: z.boolean(),
  // Copies HydraDB hasn't released yet; they go on the next sync or sweep.
  remaining: z.number().int(),
});
export type SetCompanyShareOutput = z.infer<typeof setCompanyShareOutput>;
