import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { completeOnboardingInput } from "./completeOnboarding.schema";
import { promptsFromSetup } from "./setup-prompts";

// Makes the agent who the answers say it is (after going back to an earlier
// step it still has the old ones), and closes setup by clearing the flag that
// createInstance and restartOnboarding set. Succeeding means the dashboard
// opens next time, so the wizard can load it without ending up here again.
export const completeOnboarding = protectedProcedure
  .input(completeOnboardingInput)
  .mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Your agent isn't set up yet. Reload the page to carry on.",
      });
    }
    const prompts = await promptsFromSetup(userId);
    if (prompts) {
      await db.composioClawInstance.update({
        where: { id: instance.id },
        data: prompts,
      });
    }
    // Last, so that setup stays open if the answers couldn't be applied.
    await db.onboardingState.updateMany({
      where: { userId },
      data: { redoRequested: false },
    });
    recordActivity(instance.id, {
      kind: "onboarding",
      title: "Finished onboarding",
    });

    return { success: true };
  });
