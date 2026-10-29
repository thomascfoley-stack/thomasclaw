import { z } from "zod";

export const SPACE_NAME_MAX = 40;

export const createSpaceInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the space")
    .max(SPACE_NAME_MAX, `Keep it under ${SPACE_NAME_MAX} characters`),
});

export type CreateSpaceInput = z.infer<typeof createSpaceInput>;
