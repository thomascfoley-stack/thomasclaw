import { z } from "zod";

export const recheckSignalsInput = z.object({});

export type RecheckSignalsInput = z.infer<typeof recheckSignalsInput>;
