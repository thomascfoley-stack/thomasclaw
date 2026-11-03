import { protectedProcedure } from "~/server/api/trpc";
import { companyName, isCompanyMember } from "~/server/company/access";
import {
  COMPANY_MODEL_IDS,
  type CompanyModelId,
} from "./createInstance.schema";
import {
  currentCompanyProviderModelId,
  isCompanyModelConfigured,
} from "./agent/resolve-model";
import { houseModelLabel } from "./agent/house-model-line";

// Line-level, not version-specific: the slots change model on their own.
const COMPANY_DESCRIPTIONS: Record<CompanyModelId, string> = {
  "company/gpt": "OpenAI's flagship",
  "company/gpt-mini": "Small · fast & cheap",
  "company/gemini-flash": "Google's fast all-rounder",
  "company/gemini-flash-lite": "Small · fastest & cheapest",
};

const COMPANY_COST: Record<CompanyModelId, string> = {
  "company/gpt": "$$$",
  "company/gpt-mini": "$",
  "company/gemini-flash": "$$",
  "company/gemini-flash-lite": "$",
};

// The company-funded models for a company member, labelled with the provider
// model each slot serves right now. Non-members get none, and a slot the
// owner hasn't set a key for is left out.
export const getCompanyModels = protectedProcedure.query(async ({ ctx }) => {
  if (!isCompanyMember(ctx.session.user)) {
    return { company: null, models: [] };
  }
  const models = await Promise.all(
    COMPANY_MODEL_IDS.filter(isCompanyModelConfigured).map(async (id) => ({
      value: id,
      label: houseModelLabel(await currentCompanyProviderModelId(id)),
      description: COMPANY_DESCRIPTIONS[id],
      cost: COMPANY_COST[id],
    })),
  );
  return { company: companyName(), models };
});
