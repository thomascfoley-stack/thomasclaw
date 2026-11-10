import { z } from "zod";

export const dailyBriefToolInput = z.object({});
export type DailyBriefToolInput = z.infer<typeof dailyBriefToolInput>;
