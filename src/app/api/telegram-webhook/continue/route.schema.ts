import { z } from "zod";
import { MAX_RUN_SEGMENTS } from "~/server/api/routers/trustclaw/agent/run-segments";

export const telegramContinueInput = z.object({
  instanceId: z.string(),
  chatId: z.string(),
  // The Telegram update the chain answers - its supersede and claim key.
  updateId: z.number().int(),
  // The user's message, which every segment works on.
  text: z.string(),
  conversationId: z.string(),
  // An earlier segment already sent the user text.
  sentText: z.boolean(),
  segment: z.number().int().min(2).max(MAX_RUN_SEGMENTS),
});

export type TelegramContinueInput = z.infer<typeof telegramContinueInput>;
