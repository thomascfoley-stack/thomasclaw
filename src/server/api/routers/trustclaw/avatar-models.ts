import { db } from "~/server/clients/db";
import { findClaudeModel } from "~/server/clients/anthropic-models";
import { decryptSecret } from "~/server/clients/crypto";
import { instanceAnthropicKey } from "./agent/resolve-model";
import { DEFAULT_MODEL } from "./createInstance.schema";

// Who is asked first when the main model can't look at a picture: the
// providers whose models are trained to give positions in one, then the rest.
const PROVIDERS = [
  "google",
  "anthropic",
  "openai",
  "moonshot",
  "xai",
  "openrouter",
];

const rankOf = (provider: string) => {
  const at = PROVIDERS.indexOf(provider.toLowerCase());
  return at < 0 ? PROVIDERS.length : at;
};

function readable(stored: string | null) {
  try {
    return !!stored && !!decryptSecret(stored);
  } catch {
    return false;
  }
}

interface Looker {
  modelId: string;
  // What the person knows it by, when it isn't the main one.
  otherName: string | null;
}

// The models that may look at this person's picture, in the order to try them:
// the main one, on whatever key it always runs on, then the others. Those only
// ever run on a key this person stored. One without such a key is left out
// here, because resolveAgentModel would put a company member's Claude on the
// company's.
export async function* modelsToAsk(
  instanceId: string,
  mainModelId: string,
): AsyncGenerator<Looker> {
  yield { modelId: mainModelId, otherName: null };

  const customs = await db.customModel.findMany({
    where: { instanceId, providerApiKey: { not: null } },
    select: {
      modelId: true,
      label: true,
      provider: true,
      providerApiKey: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  const others = customs.filter((model) => readable(model.providerApiKey));
  const claudeKey = await instanceAnthropicKey(instanceId);
  const claude = claudeKey && (await findClaudeModel(claudeKey, DEFAULT_MODEL));
  if (claude) {
    others.push({
      modelId: DEFAULT_MODEL,
      label: claude.label,
      provider: "anthropic",
      providerApiKey: null,
    });
  }
  others.sort((a, b) => rankOf(a.provider) - rankOf(b.provider));
  for (const { modelId, label } of others) {
    if (modelId !== mainModelId) yield { modelId, otherName: label };
  }
}
