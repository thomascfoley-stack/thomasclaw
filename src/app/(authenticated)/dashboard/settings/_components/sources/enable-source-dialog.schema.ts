import { z } from "zod";
import { backfillDays } from "~/server/knowledge/sources/sources.schema";

// The dialog edits exclusions as free text (one entry per line or comma);
// the submit handler turns it into the procedure's structured input. Slack
// sources pick channels from the workspace listing instead.
export const enableSourceFormInput = z.object({
  backfillDays,
  labels: z.string().max(2000),
  senders: z.string().max(5000),
  channels: z.array(z.string().trim().min(1).max(64)).max(100),
  // Slack: every conversation, direct and group messages included.
  allConversations: z.boolean(),
});
export type EnableSourceFormInput = z.infer<typeof enableSourceFormInput>;

export function splitEntries(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  ];
}
