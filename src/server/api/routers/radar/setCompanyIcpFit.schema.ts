import { z } from "zod";

export const setCompanyIcpFitInput = z.object({
  companyId: z.string().min(1),
  // 0-100; null clears the score (falls back to the ICP-buyer rule).
  icpFit: z.number().int().min(0).max(100).nullable(),
});

export type SetCompanyIcpFitInput = z.infer<typeof setCompanyIcpFitInput>;
