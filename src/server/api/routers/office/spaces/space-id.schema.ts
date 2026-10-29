import { z } from "zod";

export const spaceIdInput = z.object({ spaceId: z.string().min(1) });
export type SpaceIdInput = z.infer<typeof spaceIdInput>;
