import { z } from "zod";

export const getHandoffInput = z.object({ id: z.string().min(1) });

export type GetHandoffInput = z.infer<typeof getHandoffInput>;
