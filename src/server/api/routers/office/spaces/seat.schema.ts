import { z } from "zod";
import { HEADLINE_MAX } from "~/server/office/spaces/seatable";

export const seatBotInput = z.object({
  spaceId: z.string().min(1),
  botId: z.string().min(1),
  headline: z
    .string()
    .trim()
    .max(HEADLINE_MAX, `Keep the headline under ${HEADLINE_MAX} characters`)
    .optional(),
});
export type SeatBotInput = z.infer<typeof seatBotInput>;

export const seatRefInput = z.object({
  spaceId: z.string().min(1),
  botId: z.string().min(1),
});

export const setSeatSharingInput = seatRefInput.extend({
  shareWork: z.boolean(),
});
export type SetSeatSharingInput = z.infer<typeof setSeatSharingInput>;
