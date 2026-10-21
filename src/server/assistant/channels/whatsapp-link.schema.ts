import { z } from "zod";

export const whatsAppLinkState = z.discriminatedUnion("status", [
  // WhatsApp isn't configured (or is off) on this deployment.
  z.object({ status: z.literal("unavailable") }),
  z.object({ status: z.literal("unlinked") }),
  // A code arrived from this number; the user confirms it on the web.
  z.object({
    status: z.literal("pending"),
    identityId: z.string(),
    displayHint: z.string(),
    // The number confirming would replace, if one is linked.
    replacing: z.string().nullable(),
  }),
  z.object({
    status: z.literal("linked"),
    displayHint: z.string(),
    linkedAt: z.date(),
  }),
]);
export type WhatsAppLinkState = z.infer<typeof whatsAppLinkState>;

export const createLinkCodeInput = z.object({
  // The explicit opt-in Meta requires before a business messages a user.
  optIn: z
    .boolean()
    .refine((agreed) => agreed, "Tick the box to agree to WhatsApp messages."),
});
export type CreateLinkCodeInput = z.infer<typeof createLinkCodeInput>;

export const createLinkCodeOutput = z.object({
  code: z.string(),
  expiresAt: z.date(),
  chatLink: z.string().nullable(),
});

export const identityIdInput = z.object({ identityId: z.string().min(1) });
export type IdentityIdInput = z.infer<typeof identityIdInput>;
