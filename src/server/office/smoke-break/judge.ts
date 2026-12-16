import "server-only";
import { generateText } from "ai";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { lightThinking } from "~/server/api/routers/trustclaw/agent/model-traits";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { extractJsonObject, judgePrompt, type JudgeSpace } from "./prompts";
import { usageOf } from "./rounds";
import {
  smokeBreakVerdict,
  type SmokeBreakLine,
  type SmokeBreakParticipant,
  type SmokeBreakVerdict,
} from "./schema";

// The judge reads the whole night and returns the top ideas as JSON. It
// tries each voice in turn (Claude when the user has a key, then their main
// model), twice each, so one flaky answer never loses the night.

const JUDGE_TIMEOUT_MS = 80_000;
// How far past the night's deadline the judge may run. The function is killed
// 70 s after it (run-single-job.ts); the email and the last writes need the rest.
const JUDGE_OVERTIME_MS = 40_000;
const JUDGE_MIN_MS = 10_000;
const JUDGE_MAX_TOKENS = 16_000;

const UNREADABLE = "The AI's answer couldn't be read. Try again.";
const TOO_SLOW = "The AI took too long to answer. Try again.";

// Reading fails in words only a programmer knows; those are for the log.
function readVerdict(voice: string, text: string): SmokeBreakVerdict | null {
  try {
    return smokeBreakVerdict.parse(JSON.parse(extractJsonObject(text)));
  } catch (error) {
    console.error(
      `[smoke-break] couldn't read the judge (${voice}): ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

export async function judge(params: {
  instanceId: string;
  ownerName: string;
  transcript: SmokeBreakLine[];
  participants: SmokeBreakParticipant[];
  voices: string[];
  space?: JudgeSpace;
  // Epoch ms by which the night should be done.
  deadlineAt: number;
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
      const left = params.deadlineAt + JUDGE_OVERTIME_MS - Date.now();
      if (left < JUDGE_MIN_MS) throw new Error(lastError);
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
          ...lightThinking(voice),
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(Math.min(JUDGE_TIMEOUT_MS, left)),
        });
        params.onUsage(usageOf(response.usage));
        if (!response.text.trim()) {
          lastError = `The judge (${voice}) answered with nothing.`;
          continue;
        }
        const verdict = readVerdict(voice, response.text);
        if (verdict) return verdict;
        lastError = UNREADABLE;
      } catch (error) {
        const slow = error instanceof Error && error.name === "TimeoutError";
        lastError = slow ? TOO_SLOW : parseAgentError(error);
        console.error(
          `[smoke-break] the judge (${voice}) failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  throw new Error(lastError);
}
