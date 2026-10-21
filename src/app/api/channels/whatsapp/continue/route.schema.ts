import { z } from "zod";
import { MAX_RUN_SEGMENTS } from "~/server/api/routers/trustclaw/agent/run-segments";

export const whatsAppContinueInput = z.object({
  instanceId: z.string(),
  waId: z.string(),
  // The inbound wamid the chain answers - its supersede and claim key.
  messageId: z.string(),
  // The user's message, which every segment works on.
  text: z.string(),
  conversationId: z.string(),
  sentText: z.boolean(),
  segment: z.number().int().min(2).max(MAX_RUN_SEGMENTS),
});

export type WhatsAppContinueInput = z.infer<typeof whatsAppContinueInput>;
