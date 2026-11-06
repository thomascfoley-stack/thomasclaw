import { z } from "zod";
import { authorizeRequestInput } from "~/server/mcp/authorize-request.schema";

// The consent screen's answer: the original authorization request plus the
// user's decision.
export const authorizeInput = authorizeRequestInput.extend({
  decision: z.enum(["approve", "deny"]),
});
export type AuthorizeInput = z.infer<typeof authorizeInput>;

export const authorizeOutput = z.object({ redirectTo: z.string().url() });
export type AuthorizeOutput = z.infer<typeof authorizeOutput>;
