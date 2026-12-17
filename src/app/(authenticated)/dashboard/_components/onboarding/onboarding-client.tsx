"use client";

import { useState } from "react";
import { MotionConfig } from "framer-motion";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import {
  showErrorToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Onboarding } from "./onboarding";
import { OnboardingSkeleton } from "./onboarding.skeleton";

// Long past any page load that is still going to happen.
const OPENING_LIMIT_MS = 20_000;

interface OnboardingClientProps {
  hasExistingInstance: boolean;
  hasOnboardingState: boolean;
  emptyAccount: RouterOutputs["trustclaw"]["getStatus"]["emptyAccount"];
}

export function OnboardingClient({
  hasExistingInstance,
  hasOnboardingState,
  emptyAccount,
}: OnboardingClientProps) {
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
        emptyAccount={emptyAccount}
        savedState={data?.onboardingState ?? null}
        finishing={finishing}
        onComplete={() => {
          void (async () => {
            setFinishing(true);
            try {
              await completeOnboarding.mutateAsync();
            } catch {
              // Toasted by onError; stay on the wizard rather than loading
              // this same page again.
              setFinishing(false);
              return;
            }
            // A real page load: router.refresh() now and then left the wizard
            // up for good, and it never says when it fails.
            window.location.replace("/dashboard");
            setTimeout(() => {
              setFinishing(false);
              showErrorToast(
                "Your agent is ready, but the page is slow to open. Reload it if nothing happens.",
              );
            }, OPENING_LIMIT_MS);
          })();
        }}
      />
    </MotionConfig>
  );
}
