import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { syncTeamJobs } from "~/server/agents/jobs";
import {
  STANDUP_JOB_KIND,
  WEEKLY_REVIEW_JOB_KIND,
  type TeamJobKind,
} from "~/server/agents/schedule";
import { recordActivity } from "./activity-memory";
import { setAgentTeamSettingsInput } from "./setAgentTeamSettings.schema";

// Turns the morning standup and the weekly review on or off.
export const setAgentTeamSettings = protectedProcedure
  .input(setAgentTeamSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const updated = await db.composioClawInstance.update({
      where: { id: instance.id },
      data: {
        ...(input.standup !== undefined ? { standupEnabled: input.standup } : {}),
        ...(input.review !== undefined
          ? { agentReviewEnabled: input.review }
          : {}),
      },
      select: { standupEnabled: true, agentReviewEnabled: true },
    });
    const switched: TeamJobKind[] = [];
    if (input.standup !== undefined) switched.push(STANDUP_JOB_KIND);
    if (input.review !== undefined) switched.push(WEEKLY_REVIEW_JOB_KIND);
    await syncTeamJobs(instance.id, { timezone: input.timezone, switched });
    recordActivity(instance.id, {
      kind: "schedule",
      key: "agent_team_rituals",
      title: `Morning standup ${updated.standupEnabled ? "on" : "off"}, weekly review ${updated.agentReviewEnabled ? "on" : "off"}`,
    });
    return {
      standup: updated.standupEnabled,
      review: updated.agentReviewEnabled,
    };
  });
