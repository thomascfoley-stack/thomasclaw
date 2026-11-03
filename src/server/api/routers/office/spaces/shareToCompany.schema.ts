import { z } from "zod";
import { SHARE_TEXT_MAX } from "~/server/office/spaces/limits";

// What can go into the company brain from outside the Office: a memory the
// user holds, or one of their chat answers. Notes go through `share` with
// the company space's id like any space.
export const shareToCompanyInput = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("memory"),
    memoryId: z.string().min(1).max(200),
    text: z
      .string()
      .trim()
      .min(1, "That memory is empty")
      .max(SHARE_TEXT_MAX, "That's too long for one share"),
  }),
  // A chat answer: the stored row (with the question that prompted it) when
  // the id is a saved message; a reply still on screen from the live stream
  // carries a client id, so its text comes along as the fallback.
  z.object({
    from: z.literal("message"),
    messageId: z.string().min(1).max(200),
    text: z
      .string()
      .trim()
      .min(1, "That answer is empty")
      .max(SHARE_TEXT_MAX, "That's too long for one share"),
  }),
]);
export type ShareToCompanyInput = z.infer<typeof shareToCompanyInput>;
