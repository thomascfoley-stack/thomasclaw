import { protectedProcedure } from "~/server/api/trpc";
import { HOUSE_MODEL_IDS } from "./createInstance.schema";
import { currentHouseProviderModelId } from "./agent/resolve-model";
import { houseModelLabel } from "./agent/house-model-line";

type HouseModelId = (typeof HOUSE_MODEL_IDS)[number];

// Line-level, not version-specific: following slots change model on their own.
const HOUSE_DESCRIPTIONS: Record<HouseModelId, string> = {
  "house/kimi-k3": "Free · uncensored · Moonshot's flagship",
  "house/kimi-k2": "Free · uncensored · coding model",
  "house/kimi-k2.7-highspeed": "Free · uncensored · fastest output",
  "house/kimi-k2.6": "Free · uncensored · vision + thinking",
  "house/kimi-k2.5": "Free · uncensored · vision",
  "house/deepseek": "Free · uncensored · fast",
  "house/deepseek-pro": "Free · uncensored · DeepSeek's strongest",
};

// The free house models, labelled with the provider model each slot serves
// right now - a slot that follows a line picks up new DeepSeek/Kimi releases
// on its own (agent/resolve-model.ts).
export const getHouseModels = protectedProcedure.query(async () => {
  const models = await Promise.all(
    HOUSE_MODEL_IDS.map(async (id) => {
      const providerModelId = await currentHouseProviderModelId(id);
      return {
        value: id,
        label: providerModelId ? houseModelLabel(providerModelId) : id,
        description: HOUSE_DESCRIPTIONS[id],
        cost: "free",
      };
    }),
  );
  return { models };
});
