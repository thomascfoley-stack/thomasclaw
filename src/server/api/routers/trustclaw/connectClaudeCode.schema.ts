import { z } from "zod";

export const connectClaudeCodeInput = z.object({
  token: z
    .string()
    .trim()
    .min(1, "Paste the token")
    .max(2048, "Token looks too long"),
});

export type ConnectClaudeCodeInput = z.infer<typeof connectClaudeCodeInput>;
