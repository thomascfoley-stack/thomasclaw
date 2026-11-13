import { z } from "zod";

export const disconnectHarnessInput = z.object({
  harness: z.enum(["claude_code", "codex"]),
});

export type DisconnectHarnessInput = z.infer<typeof disconnectHarnessInput>;
