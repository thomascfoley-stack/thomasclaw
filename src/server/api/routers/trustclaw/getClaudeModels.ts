import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getClaudeCatalog } from "~/server/clients/anthropic-models";
import { instanceAnthropicKey } from "./agent/resolve-model";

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

// Every Claude model the caller's Anthropic key can use, live from Anthropic's
// Models API - new releases show up on their own. Without a key (or if
// Anthropic is unreachable) this is the static fallback list.
export const getClaudeModels = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  const apiKey = instance ? await instanceAnthropicKey(instance.id) : null;
  const catalog = await getClaudeCatalog(apiKey);

  // Group by tier; Anthropic lists newest first, and the stable sort keeps
  // that order within each family.
  const sorted = [...catalog.models].sort(
    (a, b) => FAMILY_RANK[familyOf(a.id)] - FAMILY_RANK[familyOf(b.id)],
  );

  const seenFamilies = new Set<Family>();
  const models = sorted.map((m) => {
    const family = familyOf(m.id);
    const isNewest = !seenFamilies.has(family);
    seenFamilies.add(family);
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

  return { models, live: catalog.live };
});
