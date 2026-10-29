import { z } from "zod";
import type { OfficeSmokeBreak } from "~/generated/prisma/client";
import { smokeBreakLine, smokeBreakParticipant, smokeBreakVerdict } from "./schema";

// One stored night, as the page reads it. Shared by the owner's card and a
// space's: the JSON columns are validated here, never trusted as typed.

const nightNotes = z.object({
  quiet: z.record(z.string()).optional(),
  context: z
    .object({
      memories: z.number(),
      knowledge: z.number(),
      radar: z.number(),
      asks: z.number(),
      results: z.number(),
    })
    .nullable()
    .optional(),
  round: z.number().optional(),
  // A space's night: how each member's email went ("sent", "off" or why not).
  emails: z.record(z.string()).optional(),
});

export function smokeBreakRow(row: OfficeSmokeBreak, withTranscript: boolean) {
  const verdict = smokeBreakVerdict.safeParse(row.ideas);
  const participants = z.array(smokeBreakParticipant).safeParse(row.participants);
  const transcript = z.array(smokeBreakLine).safeParse(row.transcript);
  const notes = nightNotes.safeParse(row.notes);
  return {
    id: row.id,
    spaceId: row.spaceId,
    dayKey: row.dayKey,
    trigger: row.trigger,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    error: row.error,
    emailTo: row.emailTo,
    emailSentAt: row.emailSentAt?.toISOString() ?? null,
    emailError: row.emailError,
    participants: participants.success ? participants.data : [],
    verdict: verdict.success ? verdict.data : null,
    quiet: notes.success ? (notes.data.quiet ?? {}) : {},
    context: notes.success ? (notes.data.context ?? null) : null,
    round: notes.success ? (notes.data.round ?? 0) : 0,
    emails: notes.success ? (notes.data.emails ?? {}) : {},
    // Only the latest night ships its conversation; the rest are ideas.
    transcript: withTranscript && transcript.success ? transcript.data : [],
  };
}
