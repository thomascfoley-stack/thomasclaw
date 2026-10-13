import { z } from "zod";

export const runScanNowInput = z.object({});

export type RunScanNowInput = z.infer<typeof runScanNowInput>;
