import { z } from "zod";

// Codex's cached sign-in (~/.codex/auth.json) for a ChatGPT login. The file
// is stored as it was sent, so keys Codex adds later survive.
export const codexAuthFile = z
  .object({
    tokens: z
      .object({
        id_token: z.string().min(1).optional(),
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        account_id: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type CodexAuthFile = z.infer<typeof codexAuthFile>;

export const codexIdClaims = z
  .object({ email: z.string().optional() })
  .passthrough();
