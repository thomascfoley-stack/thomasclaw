import { z } from "zod";

export const postHeldSignalsInput = z.object({});

export type PostHeldSignalsInput = z.infer<typeof postHeldSignalsInput>;
