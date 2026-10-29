import "server-only";
import { generateText } from "ai";
import {
  isHouseModel,
  resolveAgentModel,
} from "~/server/api/routers/trustclaw/agent/resolve-model";
import { extractJsonObject, judgePrompt, type JudgeSpace } from "./prompts";
import { usageOf } from "./rounds";
import {
  smokeBreakVerdict,
  type SmokeBreakLine,
  type SmokeBreakParticipant,
  type SmokeBreakVerdict,
} from "./schema";

// The judge reads the whole night and returns the top ideas as JSON. It
// tries each voice in turn (Claude when the user has a key, then the house
// models), twice each, so one flaky model never loses the night.

const JUDGE_TIMEOUT_MS = 80_000;
const JUDGE_MAX_TOKENS = 6_000;
export const JUDGE_VOICES = [
  "house/deepseek",
  "house/deepseek-pro",
  "house/kimi-k3",
] as const;

export async function judge(params: {
  instanceId: string;
  ownerName: string;
  transcript: SmokeBreakLine[];
  participants: SmokeBreakParticipant[];
  voices: string[];
  space?: JudgeSpace;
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
