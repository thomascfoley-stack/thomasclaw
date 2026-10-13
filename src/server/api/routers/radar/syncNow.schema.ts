import { z } from "zod";

export const syncNowInput = z.object({});

export type SyncNowInput = z.infer<typeof syncNowInput>;
