import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { isTelegramConfigured } from "~/server/clients/telegram";

export const getStatus = protectedProcedure.query(async ({ ctx }) => {
  const userId = ctx.session.user.id;

  const [instance, onboardingState] = await db.$transaction([
    db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    }),
    db.onboardingState.findUnique({
      where: { userId },
      select: { redoRequested: true },
    }),
  ]);

  return {
    hasInstance: !!instance,
    hasOnboardingState: !!onboardingState,
    // Setup isn't finished, or the user asked to re-run it (Settings ->
    // "Re-run setup"): show the wizard even though the instance exists.
    // Nothing is deleted.
    redoOnboarding: !!instance && !!onboardingState?.redoRequested,
    telegramConfigured: isTelegramConfigured(),
    // The site has a HydraDB of its own, which the Lab, Radar's shared memory,
    // connected sources and shared spaces' graphs need. Memory itself always
    // works.
    hydraConfigured: isHydraConfigured(),
  };
});
