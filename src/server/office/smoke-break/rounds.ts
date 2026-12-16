import "server-only";
import { generateText } from "ai";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { lightThinking } from "~/server/api/routers/trustclaw/agent/model-traits";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { personaSystemPrompt, roundInstruction } from "./prompts";
import type { SmokeBreakLine, SmokeBreakParticipant } from "./schema";

// The three rounds (pitch, argue, pick) of a smoke break, shared by the
// owner's night and a space's. Everyone in a round speaks at once with one
// generateText call per turn; a turn that fails or comes back empty
// silences that participant for the night and the reason is kept. Some
// models think before they answer and the thinking counts against the output
// budget, so the budget is far above the few sentences a turn needs; the
// prompt asks them to keep it short.

const TURN_TIMEOUT_MS = 40_000;
const TURN_MAX_TOKENS = 16_000;

export type RoundsState = {
  transcript: SmokeBreakLine[];
  quiet: Map<string, string>;
  round: number;
  inputTokens: number;
  outputTokens: number;
};

export function usageOf(usage: {
  inputTokens?: number;
  outputTokens?: number;
}): { input: number; output: number } {
  return { input: usage.inputTokens ?? 0, output: usage.outputTokens ?? 0 };
}

export async function runRounds(params: {
  // Whose keys voice the models.
  instanceId: string;
  participants: SmokeBreakParticipant[];
  ownerName: string;
  office: string;
  memory: string[];
  briefing: string;
  earlierIdeas: string[];
  // Replaces the default "4 AM behind the office" framing (a space's night).
  setting?: string;
  // Standing instructions of the user's own agents, by participant id.
  instructions?: ReadonlyMap<string, string>;
  // Epoch ms by which the rounds must leave this much room for the judge.
  deadlineAt: number;
  reserveMs: number;
  // Called after each round lands, so the page can play it live.
  onRound?: (state: RoundsState) => Promise<void>;
}): Promise<RoundsState> {
  const state: RoundsState = {
    transcript: [],
    quiet: new Map(),
    round: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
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

  for (const current of [1, 2, 3] as const) {
    if (Date.now() > params.deadlineAt - params.reserveMs) break;
    state.round = current;
    const heard = [...state.transcript];
    const turns = await Promise.all(
      params.participants
        .filter((p) => !state.quiet.has(p.id))
        .map(async (p) => {
          try {
            const model = await voiceFor(p);
            const response = await generateText({
              model,
              system: personaSystemPrompt({
                participant: p,
                ownerName: params.ownerName,
                office: params.office,
                memory: params.memory,
                briefing: params.briefing,
                earlierIdeas: params.earlierIdeas,
                setting: params.setting,
                instructions: params.instructions?.get(p.id),
              }),
              messages: [
                { role: "user", content: roundInstruction(current, p, heard) },
              ],
              maxOutputTokens: TURN_MAX_TOKENS,
              ...lightThinking(p.voice),
              maxRetries: 1,
              abortSignal: AbortSignal.timeout(TURN_TIMEOUT_MS),
            });
            const used = usageOf(response.usage);
            state.inputTokens += used.input;
            state.outputTokens += used.output;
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
            const slow = error instanceof Error && error.name === "TimeoutError";
            console.error(
              `[smoke-break] ${p.name} (${p.voice}) failed: ${error instanceof Error ? error.message : String(error)}`,
            );
            return {
              p,
              line: null,
              reason: slow
                ? `took longer than ${TURN_TIMEOUT_MS / 1000} seconds`
                : // It stands in a list.
                  parseAgentError(error).replace(/\.$/, ""),
            };
          }
        }),
    );
    for (const turn of turns) {
      if (turn.line) {
        state.transcript.push({
          round: current,
          speakerId: turn.p.id,
          speaker: turn.p.name,
          text: turn.line,
          at: new Date().toISOString(),
        });
      } else {
        state.quiet.set(turn.p.id, turn.reason ?? "no answer");
        console.error(
          `[smoke-break] ${turn.p.name} (${turn.p.voice}) stayed quiet: ${turn.reason}`,
        );
      }
    }
    if (params.onRound) await params.onRound(state).catch(() => undefined);
  }
  return state;
}

export function quietSummary(
  quiet: Map<string, string>,
  participants: SmokeBreakParticipant[],
): string {
  return [...quiet.entries()]
    .map(([id, reason]) => {
      const name = participants.find((p) => p.id === id)?.name ?? id;
      return `${name}: ${reason}`;
    })
    .join("; ");
}
