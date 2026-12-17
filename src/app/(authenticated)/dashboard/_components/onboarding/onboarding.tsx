"use client";

import { useState } from "react";
import { AnimatePresence } from "framer-motion";

import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { browserTimezone } from "../browser-timezone";
import {
  STEP_ORDER,
  WRITING_STYLES,
  PERSONALITIES,
  WRITING_STYLE_ITEM_MAP,
  PERSONALITY_OUTFIT_MAP,
  type Step,
  type WritingStyleKey,
  type PersonalityKey,
} from "./onboarding.consts";
import { OnboardingClawLogo } from "./onboarding-claw-logo";
import { NameStep } from "./name-step";
import { WritingStyleStep } from "./writing-style-step";
import { PersonalityStep } from "./personality-step";
import { EmojiStep } from "./emoji-step";
import { LoreStep } from "./lore-step";
import { ModelStep } from "./model-step";
import { IntegrationsStep } from "./integrations-step";
import { TelegramStep } from "./telegram-step";
import { OtherAccountLink } from "./other-account-link";
import { ProgressDots } from "./progress-dots";

type AnimationState =
  | "idle"
  | "happy"
  | "thinking"
  | "celebrating"
  | "listening";

interface OnboardingWizardState {
  name: string;
  writingStyle: WritingStyleKey | null;
  funWritingStyle: WritingStyleKey | null;
  personality: PersonalityKey | null;
  emoji: string | null;
  lore: string;
}

function getAnimationState(step: Step): AnimationState {
  switch (step) {
    case "name":
      return "happy";
    case "writing-style":
      return "idle";
    case "personality":
      return "idle";
    case "emoji":
      return "celebrating";
    case "lore":
      return "listening";
    case "model":
      return "thinking";
    case "integrations":
      return "celebrating";
    case "telegram":
      return "idle";
  }
}

interface SavedOnboardingState {
  currentStep: string;
  name: string;
  writingStyle: string | null;
  funWritingStyle: string | null;
  personality: string | null;
  emoji: string | null;
  lore: string;
}

interface OnboardingProps {
  onComplete: () => void;
  // The finished setup is being applied; the dashboard replaces this next.
  finishing: boolean;
  hasExistingInstance?: boolean;
  // What made this account, when there is nothing in it yet.
  emptyAccount?: "google" | "vercel" | null;
  savedState?: SavedOnboardingState | null;
}

function isValidStep(s: string): s is Step {
  return (STEP_ORDER satisfies readonly Step[]).some((step) => step === s);
}

export function Onboarding({
  onComplete,
  finishing,
  hasExistingInstance = false,
  emptyAccount,
  savedState,
}: OnboardingProps) {
  const [chosenStep, setStep] = useState<Step>(() => {
    const saved = savedState?.currentStep;
    if (!saved || !isValidStep(saved)) return "name";
    // The steps after "model" set up an agent, so there has to be one.
    return !hasExistingInstance &&
      STEP_ORDER.indexOf(saved) > STEP_ORDER.indexOf("model")
      ? "model"
      : saved;
  });
  // The page setup opens with: the first one, or where it was left.
  const [openedAt] = useState(chosenStep);
  const [wizardState, setWizardState] = useState<OnboardingWizardState>(() => ({
    name: savedState?.name ?? "",
    writingStyle:
      WRITING_STYLES.find((s) => s.key === savedState?.writingStyle)?.key ??
      null,
    funWritingStyle:
      WRITING_STYLES.find((s) => s.key === savedState?.funWritingStyle)?.key ??
      null,
    personality:
      PERSONALITIES.find((p) => p.key === savedState?.personality)?.key ?? null,
    emoji: savedState?.emoji ?? null,
    lore: savedState?.lore ?? "",
  }));
  const [instanceCreated, setInstanceCreated] = useState(hasExistingInstance);

  const utils = trpc.useUtils();

  const { data: statusData } = trpc.trustclaw.getStatus.useQuery();
  // Default FALSE while getStatus is unresolved: routing a user into the
  // telegram step on a deployment without a bot renders a blank dead end.
  const telegramConfigured = statusData?.telegramConfigured ?? false;
  // A saved "telegram" step on a deployment without a bot would render nothing
  // forever: show what is the last step there. The wizard never finishes by
  // itself, since finishing loads the page again.
  const step =
    chosenStep === "telegram" && statusData && !telegramConfigured
      ? "integrations"
      : chosenStep;

  const createInstance = trpc.trustclaw.createInstance.useMutation({
    onSuccess: () => {
      void utils.trustclaw.getInstance.invalidate();
      void utils.trustclaw.getPersonalities.invalidate();
    },
  });

  // Persists are fire-and-forget (void persistState) - without onError a
  // failed save would silently lose the user's progress.
  const saveState = trpc.trustclaw.saveOnboardingState.useMutation({
    onError: trpcToastOnError,
  });

  const persistState = (currentStep: Step) =>
    saveState.mutateAsync({ currentStep, ...wizardState });

  const goToStep = (nextStep: Step) => {
    setStep(nextStep);
    void persistState(nextStep);
  };

  const goBack = () => {
    const prevStep = STEP_ORDER[STEP_ORDER.indexOf(step) - 1];
    if (prevStep) goToStep(prevStep);
  };

  const ensureAgent = async () => {
    if (instanceCreated) return;
    // The agent is written from the saved answers, so they must COMMIT first -
    // the per-step saves are fire-and-forget and can lose the race on slow
    // connections.
    await persistState("model");
    await createInstance.mutateAsync({
      timezone: browserTimezone() ?? undefined,
    });
    setInstanceCreated(true);
  };

  // Finishing writes the agent from the saved answers, so a save still on its
  // way has to land first.
  const finish = async () => {
    try {
      await persistState(step);
    } catch {
      return; // Toasted by saveState.
    }
    onComplete();
  };

  const writingStyleItem = wizardState.writingStyle
    ? (WRITING_STYLE_ITEM_MAP[wizardState.writingStyle] ?? null)
    : null;

  const personalityOutfit = wizardState.personality
    ? (PERSONALITY_OUTFIT_MAP[wizardState.personality] ?? null)
    : null;

  return (
    <div className="relative flex min-h-full items-start justify-center p-4 pt-12 md:pt-20">
      <div
        className="ambient-glow pointer-events-none absolute inset-0"
        aria-hidden
      />
      <div className="relative w-full max-w-lg">
        <div className="mb-6 flex flex-col items-center">
          <OnboardingClawLogo
            name={wizardState.name || null}
            writingStyleItem={writingStyleItem}
            personalityOutfit={personalityOutfit}
            emoji={wizardState.emoji}
            animationState={getAnimationState(step)}
          />
        </div>

        <ProgressDots
          current={STEP_ORDER.indexOf(step) + 1}
          // The telegram step only exists when the deployment has a bot, so
          // the flow really ends at integrations otherwise.
          total={telegramConfigured ? STEP_ORDER.length : STEP_ORDER.length - 1}
        />

        <AnimatePresence mode="wait">
          {step === "name" && (
            <NameStep
              key="name"
              value={wizardState.name}
              onChange={(name) => setWizardState((prev) => ({ ...prev, name }))}
              onNext={() => goToStep("writing-style")}
            />
          )}

          {step === "writing-style" && (
            <WritingStyleStep
              key="writing-style"
              professional={wizardState.writingStyle}
              fun={wizardState.funWritingStyle}
              onChangeProfessional={(writingStyle) =>
                setWizardState((prev) => ({ ...prev, writingStyle }))
              }
              onChangeFun={(funWritingStyle) =>
                setWizardState((prev) => ({ ...prev, funWritingStyle }))
              }
              onNext={() => goToStep("personality")}
              onBack={goBack}
            />
          )}

          {step === "personality" && (
            <PersonalityStep
              key="personality"
              value={wizardState.personality}
              onChange={(personality) =>
                setWizardState((prev) => ({ ...prev, personality }))
              }
              onNext={() => goToStep("emoji")}
              onBack={goBack}
            />
          )}

          {step === "emoji" && (
            <EmojiStep
              key="emoji"
              value={wizardState.emoji}
              onChange={(emoji) =>
                setWizardState((prev) => ({ ...prev, emoji }))
              }
              onNext={() => goToStep("lore")}
              onBack={goBack}
            />
          )}

          {step === "lore" && (
            <LoreStep
              key="lore"
              value={wizardState.lore}
              onChange={(lore) => setWizardState((prev) => ({ ...prev, lore }))}
              onNext={() => goToStep("model")}
              onBack={goBack}
              onSkip={() => goToStep("model")}
            />
          )}

          {step === "model" && (
            <ModelStep
              key="model"
              ensureAgent={ensureAgent}
              onNext={() => goToStep("integrations")}
              onBack={goBack}
            />
          )}

          {step === "integrations" && instanceCreated && (
            <ErrorBoundary>
              <IntegrationsStep
                key="integrations"
                onNext={() =>
                  telegramConfigured ? goToStep("telegram") : void finish()
                }
                onBack={goBack}
                isLast={!telegramConfigured}
                finishing={finishing}
              />
            </ErrorBoundary>
          )}

          {step === "telegram" && telegramConfigured && (
            <TelegramStep
              key="telegram"
              onBack={goBack}
              onSkip={() => void finish()}
              onComplete={() => void finish()}
              finishing={finishing}
            />
          )}
        </AnimatePresence>

        {(step === "name" || step === openedAt) &&
          !instanceCreated &&
          emptyAccount && <OtherAccountLink provider={emptyAccount} />}
      </div>
    </div>
  );
}
