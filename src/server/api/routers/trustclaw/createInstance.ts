import { TRPCError } from "@trpc/server";
import { Prisma } from "~/generated/prisma/client";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { findClaudeModel } from "~/server/clients/anthropic-models";
import { isCompanyMember } from "~/server/company/access";
import { createInstanceInput } from "./createInstance.schema";
import { promptsFromSetup } from "./setup-prompts";
import { ianaTimezone } from "./updateSettings.schema";
import {
  assertCompanyModelSelectable,
  claudeKeyFor,
} from "./agent/resolve-model";
import { isCompanyModel } from "./agent/company-models";

const INSTANCE_SELECT = {
  id: true,
  userId: true,
  anthropicModel: true,
  createdAt: true,
} as const;

export const createInstance = protectedProcedure
  .input(createInstanceInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const existing = await db.composioClawInstance.findUnique({
      where: { userId },
      select: INSTANCE_SELECT,
    });
    if (existing) {
      return existing;
    }

    // No instance means no Anthropic key of their own yet, so a Claude pick
    // is checked against the catalog of the company key for a member, else
    // the keyless one - the same list the onboarding step shows. A company
    // model needs a member and a configured key.
    if (isCompanyModel(input.anthropicModel)) {
      assertCompanyModelSelectable(
        input.anthropicModel,
        isCompanyMember(ctx.session.user),
      );
    } else if (
      !(await findClaudeModel(
        claudeKeyFor(ctx.session.user, null)?.apiKey ?? null,
        input.anthropicModel,
      ))
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "That Claude model isn't available.",
      });
    }

    const prompts = await promptsFromSetup(userId);
    const timezone = ianaTimezone.safeParse(input.timezone).data;

    // Atomic create: instance + its first conversation + the active pointer all
    // commit together (no orphaned conversation if a later step fails). A racing
    // create for the same user trips the userId unique constraint (P2002); treat
    // that as idempotent and return whatever the winning request created.
    try {
      return await db.$transaction(async (tx) => {
        const instance = await tx.composioClawInstance.create({
          data: {
            userId,
            anthropicModel: input.anthropicModel,
            ...prompts,
            // These run by themselves on the user's own key, so they turn
            // them on.
            smokeBreakEnabled: false,
            standupEnabled: false,
            agentReviewEnabled: false,
          },
          select: INSTANCE_SELECT,
        });
        // Every instance starts with one active chat so the UI has a
        // conversation to load immediately.
        const conversation = await tx.conversation.create({
          data: { instanceId: instance.id, title: "New chat" },
          select: { id: true },
        });
        await tx.composioClawInstance.update({
          where: { id: instance.id },
          data: { activeConversationId: conversation.id },
        });
        // Setup has steps left: a reload comes back to them until
        // completeOnboarding clears this.
        await tx.onboardingState.updateMany({
          where: { userId },
          data: { redoRequested: true },
        });
        // Accounts start on UTC; "every day at 8am" should mean 8am here.
        if (timezone) {
          await tx.user.updateMany({
            where: { id: userId, timezone: "UTC" },
            data: { timezone },
          });
        }
        return instance;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        const raced = await db.composioClawInstance.findUnique({
          where: { userId },
          select: INSTANCE_SELECT,
        });
        if (raced) return raced;
      }
      throw err;
    }
  });
