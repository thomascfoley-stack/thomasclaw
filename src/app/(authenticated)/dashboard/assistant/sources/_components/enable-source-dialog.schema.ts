import { z } from "zod";
import { backfillDays } from "~/server/assistant/sources/sources.schema";

// The dialog edits exclusions as free text (one entry per line or comma);
// the submit handler turns it into the procedure's structured input.
export const enableSourceFormInput = z.object({
  backfillDays,
  labels: z.string().max(2000),
  senders: z.string().max(5000),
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
