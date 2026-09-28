import {
  hydraIngestMemories,
  hydraQuery,
  hydraSkillCollectionFor,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import type { SkillForPrompt } from "./skills";

// Below this many skills, every enabled skill still fits comfortably in the
// system prompt and a HydraDB round-trip would only add latency. Semantic
// selection earns its keep once the list outgrows the prompt.
export const SKILL_SELECTION_THRESHOLD = 8;

// How many candidates to ask HydraDB for. Generous: a false negative (a skill
// the agent needed but never saw) is far worse than a few extra prompt tokens.
const SKILL_CANDIDATES = 12;

// HydraDB has no delete in our client, so a renamed or deleted skill leaves a
// stale entry behind forever. That is safe by construction: selection only
// ever *filters* the live Postgres rows, so a stale hit matches nothing. This
// marker line is what ties a hit back to a row.
function skillMarker(name: string): string {
  return `Skill: ${name}`;
}

function skillDocument(skill: { name: string; whenToUse: string }): string {
  return `${skillMarker(skill.name)}\nWhen to use: ${skill.whenToUse}`;
}

// Mirror a skill's trigger text into its instance's skill collection. Never
// throws: failing to index must not fail the create/update the user asked for
// - it only means selection falls back to "send them all".
export async function indexSkillInHydra(
  instanceId: string,
  skill: { name: string; whenToUse: string },
): Promise<void> {
  if (!isHydraConfigured()) return;
  try {
    await hydraIngestMemories({
      texts: [skillDocument(skill)],
      collection: hydraSkillCollectionFor(instanceId),
      // Store the trigger text verbatim - fact extraction would shred the
      // marker line that maps a hit back to its skill.
      infer: false,
    });
  } catch (err) {
    console.error(
      `[skill-retrieval] index failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

// Narrow the enabled skills to the ones plausibly relevant to this turn.
// Fails open in every direction: not configured, no message, too few skills,
// HydraDB down, or nothing matched all return the full list, so a context-layer
// problem can never silently strip the agent's abilities.
export async function selectSkillsForTurn(
  enabled: SkillForPrompt[],
  instanceId: string,
  userMessage: string,
): Promise<SkillForPrompt[]> {
  if (
    enabled.length <= SKILL_SELECTION_THRESHOLD ||
    !isHydraConfigured() ||
    userMessage.trim().length === 0
  ) {
    return enabled;
  }

  try {
    const { hits } = await hydraQuery({
      query: userMessage,
      collection: hydraSkillCollectionFor(instanceId),
      maxResults: SKILL_CANDIDATES,
      // Per-turn path - keep the added latency off the hot path.
      mode: "fast",
    });

    const matched = enabled.filter((skill) =>
      hits.some((hit) => hit.content.includes(skillMarker(skill.name))),
    );

    return matched.length > 0 ? matched : enabled;
  } catch (err) {
    console.error(
      `[skill-retrieval] selection failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return enabled;
  }
}
