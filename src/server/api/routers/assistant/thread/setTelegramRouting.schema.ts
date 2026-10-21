import { z } from "zod";

export const setTelegramRoutingInput = z.object({ enabled: z.boolean() });
export type SetTelegramRoutingInput = z.infer<typeof setTelegramRoutingInput>;
