import { zodSchema } from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import { db } from "~/server/clients/db";
import {
  smokeBreakLine,
  smokeBreakParticipant,
  smokeBreakVerdict,
} from "~/server/office/smoke-break/schema";
import {
  smokeBreakIdeasSchema,
  type SmokeBreakIdeasInput,
} from "./smoke-break-ideas.schema";

// Keeps a transcript readable in context: the full night can run to dozens
// of lines across three rounds.
const TRANSCRIPT_MAX_LINES = 60;
const TRANSCRIPT_MAX_CHARS = 600;

const participantList = z.array(smokeBreakParticipant);
const transcriptLines = z.array(smokeBreakLine);

// The Bot Office smoke break (docs/bot-office.md): what the user's agents
// pitched and argued about at 4 AM, the judge's top ideas, and whether the
// morning email went out. Reads only this instance's rows, and not the nights of
// the spaces its owner runs: those are shared memory, which space_search reads
// and holds writes for.
export function createSmokeBreakIdeasTool(
  instanceId: string,
): Tool<SmokeBreakIdeasInput, Record<string, unknown>> {
  return {
    description:
      "Read the ideas the user's agents came up with at the Bot Office smoke break (the nightly session where the agents and house models argue about the business) and the morning email that went out with them. Returns, newest first, each night's top ideas (title, summary, who proposed and backed it, pushback, first step, how it came about), the mood line, who took part, and whether the email was sent. Use it for 'what ideas did my agents have', 'what was in this morning's email', 'what did the bots come up with last night'.",
    inputSchema: zodSchema(smokeBreakIdeasSchema),
    execute: async ({ dayKey, limit, includeTranscript }) => {
      const rows = await db.officeSmokeBreak.findMany({
        where: { instanceId, spaceId: null, ...(dayKey ? { dayKey } : {}) },
        orderBy: { startedAt: "desc" },
        take: limit,
        select: {
          dayKey: true,
          trigger: true,
          status: true,
          startedAt: true,
          finishedAt: true,
          participants: true,
          transcript: includeTranscript,
          ideas: true,
          emailTo: true,
          emailSentAt: true,
          emailError: true,
          error: true,
        },
      });
      if (rows.length === 0) {
        return {
          breaks: [],
          note: dayKey
            ? `No smoke break on ${dayKey}.`
            : "No smoke break has run yet. It runs nightly from the Bot Office page once the user opens it.",
        };
      }

      return {
        breaks: rows.map((row) => {
          const verdict = smokeBreakVerdict.safeParse(row.ideas);
          const people = participantList.safeParse(row.participants);
          const transcript =
            includeTranscript && row.transcript
              ? transcriptLines.safeParse(row.transcript)
              : null;
          return {
            dayKey: row.dayKey,
            trigger: row.trigger,
            status: row.status,
            startedAt: row.startedAt.toISOString(),
            finishedAt: row.finishedAt?.toISOString() ?? null,
            mood: verdict.success ? verdict.data.mood : null,
            ideas: verdict.success ? verdict.data.ideas : [],
            participants: people.success ? people.data.map((p) => p.name) : [],
            email: {
              to: row.emailTo,
              sentAt: row.emailSentAt?.toISOString() ?? null,
              error: row.emailError,
            },
            error: row.error,
            ...(transcript?.success
              ? {
                  transcript: transcript.data
                    .slice(0, TRANSCRIPT_MAX_LINES)
                    .map((line) => ({
                      round: line.round,
                      speaker: line.speaker,
                      text: line.text.slice(0, TRANSCRIPT_MAX_CHARS),
                    })),
                }
              : {}),
          };
        }),
      };
    },
  };
}
