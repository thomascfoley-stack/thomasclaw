import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { completeOnboardingInput } from "./completeOnboarding.schema";
import { promptsFromSetup } from "./setup-prompts";

// Marks the wizard finished by clearing the re-run flag, and makes the agent
// who the answers say it is: on a re-run, or after going back to an earlier
// step, it already exists with the old ones. Safe to call on a fresh (non-redo)
// run too: updateMany is a no-op when no state row exists.
export const completeOnboarding = protectedProcedure
  .input(completeOnboardingInput)
  .mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;

    await db.onboardingState.updateMany({
      where: { userId },
      data: { redoRequested: false },
    });
    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (instance) {
      const prompts = await promptsFromSetup(userId);
      if (prompts) {
        await db.composioClawInstance.update({
          where: { id: instance.id },
          data: prompts,
        });
      }
      recordActivity(instance.id, {
        kind: "onboarding",
        title: "Finished onboarding",
      });
    }

    return { success: true };
  });
