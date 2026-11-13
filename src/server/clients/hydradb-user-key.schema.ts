import { z } from "zod";

export const hydraDatabasesEnvelope = z.object({
  success: z.boolean().optional(),
  data: z
    .object({ databases: z.array(z.string()).optional() })
    .nullish(),
});

export type HydraDatabasesEnvelope = z.infer<typeof hydraDatabasesEnvelope>;
