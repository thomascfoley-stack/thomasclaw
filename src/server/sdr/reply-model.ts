import "server-only";

import { generateText } from "ai";
import { lightThinking } from "~/server/api/routers/trustclaw/agent/model-traits";
import { resolveJudgeModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { SDR_REPLY_MODEL } from "./config";
import type { ReplyModel } from "./reply";

// The reply reader's model, on the deployment's own key, routed like
// Radar's judge (MOONSHOT_API_KEY, else OPENROUTER_API_KEY, then the
// fallbacks). Text in, text out: no tools are ever passed. null when no key
// is set, and the watch then runs on rules alone.
export function getReplyModel(): ReplyModel | null {
  const house = [SDR_REPLY_MODEL.modelId, ...SDR_REPLY_MODEL.fallbackModelIds]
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
        maxOutputTokens: SDR_REPLY_MODEL.maxOutputTokens,
        ...lightThinking(house.providerModelId),
        maxRetries: 0,
        abortSignal: abortSignal ?? AbortSignal.timeout(SDR_REPLY_MODEL.callTimeoutMs),
      });
      return {
        text: res.text,
        inputTokens: res.usage.inputTokens ?? null,
        outputTokens: res.usage.outputTokens ?? null,
      };
    },
  };
}
