import { z } from "zod";

// The slice of Meta's webhook payload we read. Unknown fields pass through;
// status updates and other change fields are ignored.
export const whatsAppInboundMessage = z.object({
  from: z.string(),
  id: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
});
export type WhatsAppInboundMessage = z.infer<typeof whatsAppInboundMessage>;

export const whatsAppWebhookInput = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z
            .object({
              metadata: z.object({ phone_number_id: z.string() }).optional(),
              messages: z.array(whatsAppInboundMessage).optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});
export type WhatsAppWebhookInput = z.infer<typeof whatsAppWebhookInput>;

// Messages addressed to our number, in payload order.
export function messagesForNumber(
  payload: WhatsAppWebhookInput,
  phoneNumberId: string,
): WhatsAppInboundMessage[] {
  return payload.entry.flatMap((entry) =>
    entry.changes.flatMap((change) =>
      change.field === "messages" &&
      change.value.metadata?.phone_number_id === phoneNumberId
        ? (change.value.messages ?? [])
        : [],
    ),
  );
}
