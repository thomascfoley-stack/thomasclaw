import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { findClaudeModel } from "~/server/clients/anthropic-models";
import { companyName, isCompanyMember } from "~/server/company/access";
import { updateSettingsInput } from "./updateSettings.schema";
import {
  assertCompanyModelSelectable,
  instanceClaudeKey,
  isHouseModel,
} from "./agent/resolve-model";
import { isCompanyModel } from "./agent/company-models";

// A model id must be a house model, a company model the caller may use, a
// Claude model the caller's Anthropic key (or the company's) can use (live
// catalog), or one of the caller's own custom models - don't let a client
// point the agent at an arbitrary id.
async function assertSelectableModel(
  instanceId: string,
  member: boolean,
  modelId: string,
  notCustomMessage: string,
): Promise<void> {
  if (isHouseModel(modelId)) return;
  if (isCompanyModel(modelId)) {
    assertCompanyModelSelectable(modelId, member);
    return;
  }
  if (!modelId.includes("/")) {
    const claudeKey = await instanceClaudeKey(instanceId);
    if (await findClaudeModel(claudeKey?.apiKey ?? null, modelId)) return;
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        claudeKey?.source === "company"
          ? `That Claude model isn't available on the ${companyName()} key.`
          : "That Claude model isn't available on your Anthropic key.",
    });
  }
  const owned = await db.customModel.findFirst({
    where: { instanceId, modelId },
    select: { id: true },
  });
  if (!owned) {
    throw new TRPCError({ code: "NOT_FOUND", message: notCustomMessage });
  }
}

export const updateSettings = protectedProcedure
  .input(updateSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
    });

    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Claw by Composio instance not found",
      });
    }

    const member = isCompanyMember(ctx.session.user);

    if (input.anthropicModel) {
      await assertSelectableModel(
        instance.id,
        member,
        input.anthropicModel,
        "That model isn't in your custom models.",
      );
    }

    // Same guard for the Agent A (voice/conversation) model override. A null
    // value clears the override and is always allowed.
    if (input.agentAModel) {
      await assertSelectableModel(
        instance.id,
        member,
        input.agentAModel,
        "That voice model isn't in your custom models.",
      );
    }

    // Don't let a client point activePersonalityId at a personality that
    // isn't theirs (or doesn't exist).
    if (input.activePersonalityId) {
      const owned = await db.personality.findFirst({
        where: { id: input.activePersonalityId, instanceId: instance.id },
        select: { id: true },
      });
      if (!owned) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Personality not found",
        });
      }
    }

    // Likewise, don't let a client point activeMemoryBucket at a bucket that
    // isn't theirs (or doesn't exist) - otherwise the agent could save to /
    // recall from a slug it shouldn't.
    if (input.activeMemoryBucket) {
      const owned = await db.memoryBucket.findFirst({
        where: { slug: input.activeMemoryBucket, instanceId: instance.id },
        select: { id: true },
      });
      if (!owned) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That memory bucket doesn't exist.",
        });
      }
    }

    const [updated] = await db.$transaction([
      db.composioClawInstance.update({
        where: { userId },
        data: {
          ...(input.anthropicModel && { anthropicModel: input.anthropicModel }),
          ...(input.agentAModel !== undefined && {
            agentAModel: input.agentAModel,
          }),
          ...(input.activeMemoryBucket && {
            activeMemoryBucket: input.activeMemoryBucket,
          }),
          ...(input.incognitoMode !== undefined && {
            incognitoMode: input.incognitoMode,
          }),
          ...(input.activePersonalityId !== undefined && {
            activePersonalityId: input.activePersonalityId,
          }),
        },
        select: {
          id: true,
          anthropicModel: true,
          agentAModel: true,
          activeMemoryBucket: true,
          incognitoMode: true,
          activePersonalityId: true,
          updatedAt: true,
        },
      }),
      ...(input.timezone
        ? [
            db.user.update({
              where: { id: userId },
              data: { timezone: input.timezone },
            }),
          ]
        : []),
    ]);

    const changes = [
      input.anthropicModel ? `model → ${input.anthropicModel}` : null,
      input.agentAModel !== undefined
        ? `voice model → ${input.agentAModel ?? "default"}`
        : null,
      input.activeMemoryBucket
        ? `memory bucket → ${input.activeMemoryBucket}`
        : null,
      input.incognitoMode !== undefined
        ? `incognito ${input.incognitoMode ? "on" : "off"}`
        : null,
      input.activePersonalityId !== undefined
        ? `personality → ${input.activePersonalityId ?? "none"}`
        : null,
      input.timezone ? `timezone → ${input.timezone}` : null,
    ].filter((c): c is string => c !== null);
    if (changes.length > 0) {
      recordActivity(updated.id, {
        kind: "settings",
        title: `Changed settings: ${changes.join(", ")}`,
      });
    }

    return updated;
  });
