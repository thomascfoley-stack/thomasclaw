import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { readAgentProfiles } from "./agent/agent-profile-service";
import { getAgentProfileInput } from "./getAgentProfile.schema";

// One agent's profile, read from HydraDB (the only place its text lives).
// Null for a chat that has none: not the caller's, not a named agent, or
// memory isn't configured. "writing" covers the minutes between a rewrite
// and HydraDB indexing it; "unavailable" means HydraDB didn't answer, which
// the panel says rather than showing an empty profile.
export const getAgentProfile = protectedProcedure
  .input(getAgentProfileInput)
  .query(async ({ ctx, input }) => {
    if (!isHydraConfigured()) return null;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) return null;
    // Only the caller's own agent: the profile is read by its id.
    const agent = await db.conversation.findFirst({
      where: {
        id: input.conversationId,
        instanceId: instance.id,
        isAgent: true,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!agent) return null;

    const row = await db.agentProfile
      .findUnique({
        where: { conversationId: agent.id },
        select: { refreshedAt: true },
      })
      .catch(() => null);
    const refreshedAt = row?.refreshedAt ?? null;
    try {
      const profiles = await readAgentProfiles(instance.id);
      const text = profiles.get(agent.id)?.text ?? null;
      return {
        text,
        refreshedAt,
        state: text
          ? ("ready" as const)
          : row
            ? ("writing" as const)
            : ("none" as const),
      };
    } catch (error) {
      console.error(
        `[getAgentProfile] unavailable for ${agent.id}: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      return { text: null, refreshedAt, state: "unavailable" as const };
    }
  });
