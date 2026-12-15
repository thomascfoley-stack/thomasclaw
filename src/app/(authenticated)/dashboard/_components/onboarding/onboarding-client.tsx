"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Onboarding } from "./onboarding";
import { OnboardingSkeleton } from "./onboarding.skeleton";

interface OnboardingClientProps {
  hasExistingInstance: boolean;
  hasOnboardingState: boolean;
}

export function OnboardingClient({
  hasExistingInstance,
  hasOnboardingState,
}: OnboardingClientProps) {
  const router = useRouter();
  const utils = trpc.useUtils();

  const { data, isLoading } = trpc.trustclaw.getInstance.useQuery(undefined, {
    enabled: hasOnboardingState,
  });

  // Clears the "Re-run setup" flag and applies the answers to the agent.
  const completeOnboarding = trpc.trustclaw.completeOnboarding.useMutation({
    onError: trpcToastOnError,
  });

  const [finishing, setFinishing] = useState(false);

  if (hasOnboardingState && isLoading) {
    return <OnboardingSkeleton />;
  }

  return (
    // reducedMotion="user" makes every framer-motion animation in the wizard
    // honor the OS prefers-reduced-motion setting (transforms disabled,
    // opacity fades kept).
    <MotionConfig reducedMotion="user">
      <Onboarding
        hasExistingInstance={hasExistingInstance}
        savedState={data?.onboardingState ?? null}
        finishing={finishing}
        onComplete={() => {
          void (async () => {
            setFinishing(true);
            try {
              await completeOnboarding.mutateAsync();
            } catch {
              // Toasted by onError; stay on the wizard rather than refreshing
              // into a loop where the redo flag is still set.
              setFinishing(false);
              return;
            }
            void utils.trustclaw.getStatus.invalidate();
            router.refresh();
          })();
        }}
      />
    </MotionConfig>
  );
}
