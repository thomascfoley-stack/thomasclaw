import "server-only";
import { generateText } from "ai";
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
  isHouseModel,
  resolveAgentModel,
} from "~/server/api/routers/trustclaw/agent/resolve-model";
import { isRadarUser } from "~/server/radar/access";
import { CLAUDE_MODEL_ID_PATTERN } from "~/server/api/routers/trustclaw/createInstance.schema";
import { loadOfficeForInstance } from "../load-office";
import { gatherContext, type ContextCounts } from "./context";
import { renderSmokeBreakEmail } from "./email";
import {
  describeOffice,
  extractJsonObject,
  judgePrompt,
  personaSystemPrompt,
  roundInstruction,
} from "./prompts";
import {
  BOT_VOICE_CANDIDATES,
  buildRoster,
  DEFAULT_CLAUDE_VOICE,
} from "./roster";
import {
  smokeBreakVerdict,
  type SmokeBreakLine,
  type SmokeBreakParticipant,
  type SmokeBreakVerdict,
} from "./schema";
import { sendGmail } from "./send-email";

// One smoke break, start to finish: pick who's out tonight, run three
// rounds (pitch, argue, pick) with one model call per turn, have a judge
// choose the top ideas, store it all, mirror it into HydraDB, and send the
// morning email. Turns that fail are skipped so one flaky model never
// cancels the night; the judge needs at least three lines to work with.

// The house DeepSeek models think before they answer and the thinking
// counts against the output budget, so the budgets are far above the
// few sentences a turn needs; the prompt asks them to keep it short.
const TURN_TIMEOUT_MS = 40_000;
const JUDGE_TIMEOUT_MS = 80_000;
const JUDGE_RESERVE_MS = 100_000;
const TURN_MAX_TOKENS = 1_200;
const JUDGE_MAX_TOKENS = 6_000;
const MIN_LINES_FOR_VERDICT = 3;
const JUDGE_VOICES = [
  "house/deepseek",
  "house/deepseek-pro",
  "house/kimi-k3",
] as const;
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

function dayKeyIn(timezone: string, at = new Date()): string {
  return moment.tz(at, timezone).format("YYYY-MM-DD");
}

function usageOf(usage: { inputTokens?: number; outputTokens?: number }) {
  return {
    input: usage.inputTokens ?? 0,
    output: usage.outputTokens ?? 0,
  };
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
  const timezone = moment.tz.zone(instance.user.timezone)
    ? instance.user.timezone
    : "UTC";
  const firstName = instance.user.name.trim().split(/\s+/)[0];
  const ownerName =
    firstName === undefined || firstName === "" ? "the owner" : firstName;
  const dayKey = dayKeyIn(timezone);

  const office = await loadOfficeForInstance(params.instanceId);
  const bots = office?.bots ?? [];
  const claudeVoice = instance.anthropicApiKey
    ? CLAUDE_MODEL_ID_PATTERN.test(instance.anthropicModel)
      ? instance.anthropicModel
      : DEFAULT_CLAUDE_VOICE
    : null;
  // Only house models that are actually set up voice the office's bots, so
  // a missing key silences nobody but that model itself.
  const botVoices: string[] = [];
  for (const voice of BOT_VOICE_CANDIDATES) {
    const ok = await resolveAgentModel(params.instanceId, voice)
      .then(() => true)
      .catch(() => false);
    if (ok) botVoices.push(voice);
  }
  const participants = buildRoster({ bots, dayKey, claudeVoice, botVoices });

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
  const transcript: SmokeBreakLine[] = [];
  // Who couldn't speak, and why: shown on the card and kept with the night.
  const quiet = new Map<string, string>();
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
    const officeText = describeOffice(bots);
    const { memory, briefing } = context;
    counts = context.counts;
    // The page shows what the office combed through while they walk out.
    await db.officeSmokeBreak.update({
      where: { id: row.id },
      data: { notes: notes() },
    });

    const models = new Map<
      string,
      Awaited<ReturnType<typeof resolveAgentModel>>
    >();
    const voiceFor = async (p: SmokeBreakParticipant) => {
      const hit = models.get(p.voice);
      if (hit) return hit;
      const model = await resolveAgentModel(params.instanceId, p.voice);
      models.set(p.voice, model);
      return model;
    };

    // Everyone in a round speaks at once (the round's instruction gives
    // them what was said before it), so a night fits the job's budget.
    for (const current of [1, 2, 3] as const) {
      if (Date.now() > params.deadlineAt - JUDGE_RESERVE_MS) break;
      round = current;
      const heard = [...transcript];
      const turns = await Promise.all(
        participants
          .filter((p) => !quiet.has(p.id))
          .map(async (p) => {
            try {
              const model = await voiceFor(p);
              const response = await generateText({
                model,
                system: personaSystemPrompt({
                  participant: p,
                  ownerName,
                  office: officeText,
                  memory,
                  briefing,
                  earlierIdeas,
                }),
                messages: [
                  {
                    role: "user",
                    content: roundInstruction(current, p, heard),
                  },
                ],
                maxOutputTokens: TURN_MAX_TOKENS,
                maxRetries: 1,
                // Newer Claude models refuse a temperature; house models take one.
                ...(isHouseModel(p.voice) ? { temperature: 0.9 } : {}),
                abortSignal: AbortSignal.timeout(TURN_TIMEOUT_MS),
              });
              const used = usageOf(response.usage);
              inputTokens += used.input;
              outputTokens += used.output;
              const text = response.text.replace(/\s+/g, " ").trim();
              if (!text) {
                return {
                  p,
                  line: null,
                  reason:
                    "answered with nothing (the model spent its whole budget thinking)",
                };
              }
              return { p, line: text.slice(0, 900), reason: null };
            } catch (error) {
              return {
                p,
                line: null,
                reason: error instanceof Error ? error.message : String(error),
              };
            }
          }),
      );
      for (const turn of turns) {
        if (turn.line) {
          transcript.push({
            round: current,
            speakerId: turn.p.id,
            speaker: turn.p.name,
            text: turn.line,
            at: new Date().toISOString(),
          });
        } else {
          quiet.set(turn.p.id, turn.reason ?? "no answer");
          console.error(
            `[smoke-break] ${turn.p.name} (${turn.p.voice}) stayed quiet: ${turn.reason}`,
          );
        }
      }
      // Each round lands as it finishes, so the map plays it live.
      await db.officeSmokeBreak
        .update({
          where: { id: row.id },
          data: {
            transcript: transcript as unknown as Prisma.InputJsonValue,
            notes: notes(),
          },
        })
        .catch(() => undefined);
    }

    if (transcript.length < MIN_LINES_FOR_VERDICT) {
      const why = [...quiet.entries()]
        .map(([id, reason]) => {
          const name = participants.find((p) => p.id === id)?.name ?? id;
          return `${name}: ${reason}`;
        })
        .join("; ");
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

    const summary = verdict.ideas
      .map((i, n) => `${n + 1}. ${i.title} (${i.proposedBy})`)
      .join(" · ");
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

async function judge(params: {
  instanceId: string;
  ownerName: string;
  transcript: SmokeBreakLine[];
  participants: SmokeBreakParticipant[];
  voices: string[];
  onUsage: (u: { input: number; output: number }) => void;
}): Promise<SmokeBreakVerdict> {
  let lastError = "The judge returned nothing usable.";
  for (const voice of params.voices) {
    let model: Awaited<ReturnType<typeof resolveAgentModel>>;
    try {
      model = await resolveAgentModel(params.instanceId, voice);
    } catch {
      continue;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await generateText({
          model,
          messages: [
            {
              role: "user",
              content:
                judgePrompt(params) +
                (attempt
                  ? "\n\nYour last answer was not valid JSON. Return only the JSON object."
                  : ""),
            },
          ],
          maxOutputTokens: JUDGE_MAX_TOKENS,
          maxRetries: 1,
          ...(isHouseModel(voice) ? { temperature: 0.3 } : {}),
          abortSignal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
        });
        params.onUsage(usageOf(response.usage));
        if (!response.text.trim()) {
          lastError = `The judge (${voice}) answered with nothing.`;
          continue;
        }
        const parsed = smokeBreakVerdict.safeParse(
          JSON.parse(extractJsonObject(response.text)),
        );
        if (parsed.success) return parsed.data;
        lastError = `The judge's answer didn't match the expected shape (${parsed.error.issues[0]?.message ?? "invalid"}).`;
      } catch (error) {
        lastError = `The judge (${voice}) failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }
  throw new Error(lastError);
}

const MIRROR_TEXT_MAX = 24_000;

// A copy for hydra_search and knowledge recall: the night's ideas, then the
// conversation. Never throws; the night is already stored in Neon.
function mirrorIntoHydra(params: {
  instanceId: string;
  breakId: string;
  dayKey: string;
  verdict: SmokeBreakVerdict;
  transcript: SmokeBreakLine[];
}): void {
  if (!isHydraConfigured()) return;
  const ideas = params.verdict.ideas
    .map(
      (i, n) =>
        `${n + 1}. ${i.title} (proposed by ${i.proposedBy})\n${i.summary}\nHow it came about: ${i.howItCameAbout}\nFirst step: ${i.nextStep}`,
    )
    .join("\n\n");
  const lines = params.transcript
    .map((l) => `[round ${l.round}] ${l.speaker}: ${l.text}`)
    .join("\n");
  const text = `Smoke break ${params.dayKey}. ${params.verdict.mood}\n\nTop ideas:\n${ideas}\n\nConversation:\n${lines}`;
  void hydraIngestAppKnowledge({
    collection: hydraCollectionFor(params.instanceId),
    source: {
      id: `smoke_${params.breakId}`,
      type: "office_smoke_break",
      title:
        `Smoke break ${params.dayKey}: ${params.verdict.ideas[0]?.title ?? "ideas"}`.slice(
          0,
          160,
        ),
      timestamp: new Date().toISOString(),
      text:
        text.length > MIRROR_TEXT_MAX
          ? `${text.slice(0, MIRROR_TEXT_MAX - 1)}…`
          : text,
      additionalMetadata: { entity: "smoke_break", day: params.dayKey },
    },
  }).catch((error: Error) => {
    console.error(
      `[smoke-break] couldn't mirror ${params.breakId} into HydraDB: ${error.message}`,
    );
  });
}
