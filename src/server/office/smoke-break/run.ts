import "server-only";
import moment from "moment-timezone";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraIngestAppKnowledge,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { selfUrl } from "~/server/clients/self-url";
import { sendTelegramMessageChunked } from "~/server/clients/telegram";
import {
  claudeKeySourceFor,
  resolveAgentModel,
} from "~/server/api/routers/trustclaw/agent/resolve-model";
import { isRadarUser } from "~/server/radar/access";
import { CLAUDE_MODEL_ID_PATTERN } from "~/server/api/routers/trustclaw/createInstance.schema";
import { loadAgentSpeakers, loadOfficeForInstance } from "../load-office";
import { gatherContext, type ContextCounts } from "./context";
import { renderSmokeBreakEmail } from "./email";
import { judge, JUDGE_VOICES } from "./judge";
import { describeOffice } from "./prompts";
import {
  BOT_VOICE_CANDIDATES,
  buildAgentRoster,
  DEFAULT_CLAUDE_VOICE,
} from "./roster";
import { quietSummary, runRounds } from "./rounds";
import {
  smokeBreakVerdict,
  type SmokeBreakLine,
  type SmokeBreakVerdict,
} from "./schema";
import { sendGmail } from "./send-email";

// One smoke break, start to finish: pick who's out tonight (the user's own
// agents, and the house models while there are fewer than three), read the
// briefing, run the three rounds (rounds.ts), have a judge choose the top
// ideas (judge.ts), store it all, mirror it into HydraDB, and send the
// morning email. The judge needs at least three lines to work with.

const JUDGE_RESERVE_MS = 100_000;
const MIN_LINES_FOR_VERDICT = 3;
const EARLIER_NIGHTS = 5;

export type SmokeBreakResult = {
  id: string;
  dayKey: string;
  verdict: SmokeBreakVerdict;
  lineCount: number;
  summary: string;
  inputTokens: number;
  outputTokens: number;
  emailSentAt: Date | null;
  emailError: string | null;
};

export function dayKeyIn(timezone: string, at = new Date()): string {
  return moment.tz(at, timezone).format("YYYY-MM-DD");
}

export function safeTimezone(timezone: string | null | undefined): string {
  return timezone && moment.tz.zone(timezone) ? timezone : "UTC";
}

// Only house models that are actually set up voice the office's bots, so a
// missing key silences nobody but that model itself.
export async function availableBotVoices(instanceId: string): Promise<string[]> {
  const botVoices: string[] = [];
  for (const voice of BOT_VOICE_CANDIDATES) {
    const ok = await resolveAgentModel(instanceId, voice)
      .then(() => true)
      .catch(() => false);
    if (ok) botVoices.push(voice);
  }
  return botVoices;
}

// Claude joins on the user's own Anthropic key, or on the company's for a
// company member without one (claudeKeySourceFor); resolveAgentModel picks
// the same key when it speaks.
export function claudeVoiceFor(instance: {
  anthropicApiKey: string | null;
  anthropicModel: string;
  user: { email: string; emailVerified: boolean } | null;
}): string | null {
  if (!claudeKeySourceFor(instance.user, !!instance.anthropicApiKey)) {
    return null;
  }
  return CLAUDE_MODEL_ID_PATTERN.test(instance.anthropicModel)
    ? instance.anthropicModel
    : DEFAULT_CLAUDE_VOICE;
}

export function verdictSummary(verdict: SmokeBreakVerdict): string {
  return verdict.ideas
    .map((i, n) => `${n + 1}. ${i.title} (${i.proposedBy})`)
    .join(" · ");
}

export async function runSmokeBreak(params: {
  instanceId: string;
  trigger: "schedule" | "manual";
  // Epoch ms by which the whole night must be done.
  deadlineAt: number;
}): Promise<SmokeBreakResult> {
  const instance = await db.composioClawInstance.findUnique({
    where: { id: params.instanceId },
    select: {
      id: true,
      userId: true,
      anthropicApiKey: true,
      anthropicModel: true,
      smokeBreakEmail: true,
      telegramChatId: true,
      user: {
        select: {
          name: true,
          email: true,
          emailVerified: true,
          timezone: true,
        },
      },
    },
  });
  if (!instance) throw new Error("Instance not found");
  const timezone = safeTimezone(instance.user.timezone);
  const firstName = instance.user.name.trim().split(/\s+/)[0];
  const ownerName =
    firstName === undefined || firstName === "" ? "the owner" : firstName;
  const dayKey = dayKeyIn(timezone);

  const [office, agents] = await Promise.all([
    loadOfficeForInstance(params.instanceId),
    loadAgentSpeakers(params.instanceId),
  ]);
  const bots = office?.bots ?? [];
  const claudeVoice = claudeVoiceFor(instance);
  const botVoices = await availableBotVoices(params.instanceId);
  const { participants, instructions } = buildAgentRoster({
    agents,
    claudeVoice,
    botVoices,
  });

  const row = await db.officeSmokeBreak.create({
    data: {
      instanceId: params.instanceId,
      dayKey,
      trigger: params.trigger,
      participants: participants as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });

  let inputTokens = 0;
  let outputTokens = 0;
  let transcript: SmokeBreakLine[] = [];
  // Who couldn't speak, and why: shown on the card and kept with the night.
  let quiet = new Map<string, string>();
  let counts: ContextCounts | null = null;
  let round = 0;
  const notes = () =>
    ({
      quiet: Object.fromEntries(quiet),
      context: counts,
      round,
    }) as unknown as Prisma.InputJsonValue;
  try {
    const [context, earlier] = await Promise.all([
      gatherContext({
        instanceId: params.instanceId,
        radar: isRadarUser({
          email: instance.user.email,
          emailVerified: instance.user.emailVerified,
        }),
      }),
      db.officeSmokeBreak.findMany({
        where: {
          instanceId: params.instanceId,
          spaceId: null,
          status: "succeeded",
          id: { not: row.id },
        },
        orderBy: { startedAt: "desc" },
        take: EARLIER_NIGHTS,
        select: { ideas: true },
      }),
    ]);
    const earlierIdeas = earlier.flatMap((b) => {
      const parsed = smokeBreakVerdict.safeParse(b.ideas);
      return parsed.success ? parsed.data.ideas.map((i) => i.title) : [];
    });
    counts = context.counts;
    // The page shows what the office combed through while they walk out.
    await db.officeSmokeBreak.update({
      where: { id: row.id },
      data: { notes: notes() },
    });

    const rounds = await runRounds({
      instanceId: params.instanceId,
      participants,
      ownerName,
      office: describeOffice(bots),
      memory: context.memory,
      briefing: context.briefing,
      earlierIdeas,
      instructions,
      deadlineAt: params.deadlineAt,
      reserveMs: JUDGE_RESERVE_MS,
      // Each round lands as it finishes, so the map plays it live.
      onRound: async (state) => {
        transcript = state.transcript;
        quiet = state.quiet;
        round = state.round;
        await db.officeSmokeBreak.update({
          where: { id: row.id },
          data: {
            transcript: state.transcript as unknown as Prisma.InputJsonValue,
            notes: notes(),
          },
        });
      },
    });
    transcript = rounds.transcript;
    quiet = rounds.quiet;
    round = rounds.round;
    inputTokens += rounds.inputTokens;
    outputTokens += rounds.outputTokens;

    if (transcript.length < MIN_LINES_FOR_VERDICT) {
      const why = quietSummary(quiet, participants);
      throw new Error(
        `Only ${transcript.length} ${transcript.length === 1 ? "line" : "lines"} tonight.${why ? ` Quiet: ${why}` : ""}`.slice(
          0,
          500,
        ),
      );
    }

    const verdict = await judge({
      instanceId: params.instanceId,
      ownerName,
      transcript,
      participants,
      voices: [...(claudeVoice ? [claudeVoice] : []), ...JUDGE_VOICES],
      onUsage: (u) => {
        inputTokens += u.input;
        outputTokens += u.output;
      },
    });

    const officeUrl = selfUrl("/dashboard/office");
    let emailSentAt: Date | null = null;
    let emailError: string | null = null;
    const emailTo = instance.smokeBreakEmail ? instance.user.email : null;
    if (emailTo) {
      const mail = renderSmokeBreakEmail({
        ownerName,
        dayKey,
        timezone,
        mood: verdict.mood,
        ideas: verdict.ideas,
        participants,
        lineCount: transcript.length,
        officeUrl,
      });
      try {
        await sendGmail(instance.userId, { to: emailTo, ...mail });
        emailSentAt = new Date();
      } catch (error) {
        emailError =
          error instanceof Error ? error.message : "Email could not be sent.";
      }
    }

    const summary = verdictSummary(verdict);
    await db.officeSmokeBreak.update({
      where: { id: row.id },
      data: {
        status: "succeeded",
        finishedAt: new Date(),
        transcript: transcript as unknown as Prisma.InputJsonValue,
        ideas: verdict as unknown as Prisma.InputJsonValue,
        notes: notes(),
        emailTo,
        emailSentAt,
        emailError,
        inputTokens,
        outputTokens,
      },
    });

    if (instance.telegramChatId) {
      await sendTelegramMessageChunked(
        instance.telegramChatId,
        `Smoke break, ${dayKey}: ${summary}${emailSentAt ? "\nThe full write-up is in your inbox." : ""}`,
      ).catch(() => undefined);
    }
    mirrorIntoHydra({
      instanceId: params.instanceId,
      breakId: row.id,
      dayKey,
      verdict,
      transcript,
    });

    return {
      id: row.id,
      dayKey,
      verdict,
      lineCount: transcript.length,
      summary,
      inputTokens,
      outputTokens,
      emailSentAt,
      emailError,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The smoke break failed.";
    await db.officeSmokeBreak
      .update({
        where: { id: row.id },
        data: {
          status: "failed",
          finishedAt: new Date(),
          transcript: transcript as unknown as Prisma.InputJsonValue,
          notes: notes(),
          error: message.slice(0, 500),
          inputTokens,
          outputTokens,
        },
      })
      .catch(() => undefined);
    throw error;
  }
}

const MIRROR_TEXT_MAX = 24_000;

// The night as one document: the ideas, then the conversation. Shared with
// the space night, which writes it into the space's collection instead.
export function renderSmokeBreakRecord(params: {
  dayKey: string;
  verdict: SmokeBreakVerdict;
  transcript: SmokeBreakLine[];
  heading?: string;
}): { title: string; text: string } {
  const ideas = params.verdict.ideas
    .map(
      (i, n) =>
        `${n + 1}. ${i.title} (proposed by ${i.proposedBy}${i.owner ? `, owner ${i.owner}` : ""})\n${i.summary}\nHow it came about: ${i.howItCameAbout}\nFirst step: ${i.nextStep}${i.sources.length ? `\nDrew on: ${i.sources.join("; ")}` : ""}`,
    )
    .join("\n\n");
  const lines = params.transcript
    .map((l) => `[round ${l.round}] ${l.speaker}: ${l.text}`)
    .join("\n");
  const text = `${params.heading ?? "Smoke break"} ${params.dayKey}. ${params.verdict.mood}\n\nTop ideas:\n${ideas}\n\nConversation:\n${lines}`;
  return {
    title:
      `${params.heading ?? "Smoke break"} ${params.dayKey}: ${params.verdict.ideas[0]?.title ?? "ideas"}`.slice(
        0,
        160,
      ),
    text:
      text.length > MIRROR_TEXT_MAX
        ? `${text.slice(0, MIRROR_TEXT_MAX - 1)}…`
        : text,
  };
}

// A copy for hydra_search and knowledge recall. Never throws; the night is
// already stored in Neon.
function mirrorIntoHydra(params: {
  instanceId: string;
  breakId: string;
  dayKey: string;
  verdict: SmokeBreakVerdict;
  transcript: SmokeBreakLine[];
}): void {
  if (!isHydraConfigured()) return;
  const record = renderSmokeBreakRecord(params);
  void hydraIngestAppKnowledge({
    collection: hydraCollectionFor(params.instanceId),
    source: {
      id: `smoke_${params.breakId}`,
      type: "office_smoke_break",
      title: record.title,
      timestamp: new Date().toISOString(),
      text: record.text,
      additionalMetadata: { entity: "smoke_break", day: params.dayKey },
    },
  }).catch((error: Error) => {
    console.error(
      `[smoke-break] couldn't mirror ${params.breakId} into HydraDB: ${error.message}`,
    );
  });
}
