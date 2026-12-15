import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getClaudeCatalog } from "~/server/clients/anthropic-models";
import { companyName } from "~/server/company/access";
import { claudeKeyFor, instanceAnthropicKey } from "./agent/resolve-model";

const FAMILIES = ["fable", "mythos", "opus", "sonnet", "haiku"] as const;
type Family = (typeof FAMILIES)[number] | "legacy";

// Picker order: top tier first.
const FAMILY_RANK: Record<Family, number> = {
  fable: 0,
  mythos: 1,
  opus: 2,
  sonnet: 3,
  haiku: 4,
  legacy: 5,
};

const FAMILY_TAGLINE: Record<Family, string> = {
  fable: "Most intelligent",
  mythos: "Project Glasswing",
  opus: "Most capable",
  sonnet: "Fast & balanced",
  haiku: "Fast & affordable",
  legacy: "Legacy model",
};

const FAMILY_COST: Record<Family, string> = {
  fable: "$$$$",
  mythos: "$$$$",
  opus: "$$$",
  sonnet: "$$",
  haiku: "$",
  legacy: "$",
};

function familyOf(modelId: string): Family {
  return FAMILIES.find((f) => modelId.startsWith(`claude-${f}-`)) ?? "legacy";
}

// The Claude models worth picking from: the newest of each family the caller's
// Anthropic key can use, live from Anthropic's Models API, so new releases show
// up on their own. The key is the caller's own, else the company's for a
// company member (claudeKeyFor); it never leaves the server, only which one it
// is. Models the agent is already set to are always listed; without a key they
// are all that is. Any other version goes in as a custom model.
export const getClaudeModels = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true, anthropicModel: true, agentAModel: true },
  });
  const inUse = [instance?.anthropicModel, instance?.agentAModel];
  const personalKey = instance ? await instanceAnthropicKey(instance.id) : null;
  const claudeKey = claudeKeyFor(ctx.session.user, personalKey);
  const catalog = await getClaudeCatalog(claudeKey?.apiKey ?? null);

  // Group by tier; Anthropic lists newest first, and the stable sort keeps
  // that order within each family.
  const sorted = [...catalog.models].sort(
    (a, b) => FAMILY_RANK[familyOf(a.id)] - FAMILY_RANK[familyOf(b.id)],
  );

  const seenFamilies = new Set<Family>();
  const models = sorted.flatMap((m) => {
    const family = familyOf(m.id);
    const isNewest = !seenFamilies.has(family);
    seenFamilies.add(family);
    const offered = !!claudeKey && isNewest && family !== "legacy";
    if (!offered && !inUse.includes(m.id)) return [];
    return {
      value: m.id,
      label: m.label,
      description:
        isNewest || family === "legacy"
          ? FAMILY_TAGLINE[family]
          : "Previous generation",
      cost: FAMILY_COST[family],
    };
  });

  const keySource = claudeKey?.source ?? null;
  return {
    models,
    live: catalog.live,
    keySource,
    // For the pickers' group label.
    keyLabel:
      keySource === "company"
        ? `${companyName()} key`
        : keySource === "personal"
          ? "your key"
          : null,
  };
});
