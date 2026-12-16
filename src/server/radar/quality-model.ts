import "server-only";

import { generateText } from "ai";
import { lightThinking } from "~/server/api/routers/trustclaw/agent/model-traits";
import { resolveJudgeModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { RADAR_QUALITY } from "./config";
import type { JudgeModel } from "./quality-judge";

// The signal-quality judge's model (docs/competitor-radar.md 4.9), on the
// deployment's own key (RADAR_QUALITY.modelId, "house/kimi-k3"):
// MOONSHOT_API_KEY first, else OPENROUTER_API_KEY, then
// each RADAR_QUALITY.fallbackModelIds entry (house/deepseek via
// DEEPSEEK_API_KEY). null when no key is set: the quality stage then runs
// rules only and leaves undecided signals "unjudged". Tests replace this
// module.
export function getQualityJudgeModel(): JudgeModel | null {
  const house = [RADAR_QUALITY.modelId, ...RADAR_QUALITY.fallbackModelIds]
    .map((id) => resolveJudgeModel(id))
    .find((route) => route !== null);
  if (!house) return null;
  return {
    id: house.providerModelId,
    call: async ({ system, prompt, abortSignal }) => {
      const res = await generateText({
        model: house.model,
        system,
        prompt,
        maxOutputTokens: RADAR_QUALITY.maxOutputTokens,
        ...lightThinking(house.providerModelId),
        maxRetries: 0,
        abortSignal,
      });
      return {
        text: res.text,
        inputTokens: res.usage.inputTokens ?? null,
        outputTokens: res.usage.outputTokens ?? null,
      };
    },
  };
}
