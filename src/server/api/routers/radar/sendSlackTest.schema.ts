import { z } from "zod";

export const sendSlackTestInput = z.object({});

export type SendSlackTestInput = z.infer<typeof sendSlackTestInput>;
