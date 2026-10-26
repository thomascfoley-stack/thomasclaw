import { z } from "zod";

export const getRepsInput = z.object({
  competitorSlug: z.string().optional(),
  categorySlug: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),

  status: z
    .enum(["active", "departed", "out_of_scope", "excluded", "all"])
    .default("active"),
});

export type GetRepsInput = z.infer<typeof getRepsInput>;
