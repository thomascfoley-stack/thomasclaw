import { z } from "zod";

export const sourceIdInput = z.object({ sourceId: z.string().trim().min(1) });
export type SourceIdInput = z.infer<typeof sourceIdInput>;
