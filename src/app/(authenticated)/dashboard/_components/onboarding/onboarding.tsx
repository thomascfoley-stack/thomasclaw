"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

import type { z } from "zod";
import { trpc } from "~/clients/trpc";
import {
  showTrpcErrorToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorBoundary } from "~/components/core/error-boundary";
import {
  DEFAULT_MODEL,
  onboardingModelSchema,
} from "~/server/api/routers/trustclaw/createInstance.schema";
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
import { ModelStep, type BrainProvider } from "./model-step";
import { IntegrationsStep } from "./integrations-step";
import { TelegramStep } from "./telegram-step";
import { ProgressDots } from "./progress-dots";
import { containerVariants, itemVariants } from "./onboarding.variants";
import { Spinner } from "~/components/ui/spinner";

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
  anthropicModel: z.infer<typeof onboardingModelSchema>;
  provider: BrainProvider;
  // In-memory only - never persisted to onboardingState (it's a secret).
  apiKey: string;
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
  anthropicModel: string;
}

interface OnboardingProps {
  onComplete: () => void;
  hasExistingInstance?: boolean;
  savedState?: SavedOnboardingState | null;
}

function isValidStep(s: string): s is Step {
  return (STEP_ORDER satisfies readonly Step[]).some((step) => step === s);
}

export function Onboarding({
  onComplete,
  hasExistingInstance = false,
  savedState,
}: OnboardingProps) {
  const initialStep: Step =
    savedState?.currentStep && isValidStep(savedState.currentStep)
      ? savedState.currentStep
      : "name";

  const [step, setStep] = useState<Step>(initialStep);
  const [wizardState, setWizardState] = useState<OnboardingWizardState>(() => {
    const parsedModel = onboardingModelSchema.safeParse(
      savedState?.anthropicModel,
    );
    return {
      name: savedState?.name ?? "",
      writingStyle:
        WRITING_STYLES.find((s) => s.key === savedState?.writingStyle)?.key ??
        null,
      funWritingStyle:
        WRITING_STYLES.find((s) => s.key === savedState?.funWritingStyle)
          ?.key ?? null,
      personality:
        PERSONALITIES.find((p) => p.key === savedState?.personality)?.key ??
        null,
      emoji: savedState?.emoji ?? null,
      lore: savedState?.lore ?? "",
      anthropicModel: parsedModel.success ? parsedModel.data : DEFAULT_MODEL,
      provider:
        parsedModel.success && parsedModel.data.startsWith("company/")
          ? "company"
          : "anthropic",
      apiKey: "",
    };
  });

  const savedStepIndex =
    savedState?.currentStep && isValidStep(savedState.currentStep)
      ? STEP_ORDER.indexOf(savedState.currentStep)
      : -1;
  const [instanceCreated, setInstanceCreated] = useState(
    hasExistingInstance || savedStepIndex > STEP_ORDER.indexOf("model"),
  );

  const utils = trpc.useUtils();

  const { data: statusData } = trpc.trustclaw.getStatus.useQuery();
  // Default FALSE while getStatus is unresolved: routing a user into the
  // telegram step on a deployment without a bot renders a blank dead end.
  const telegramConfigured = statusData?.telegramConfigured ?? false;

  // Whether a key is actually on the instance - instanceCreated is NOT a
  // proxy for this (key validation can fail after the instance exists, and
  // the wizard would then falsely show "already saved" and let the user
  // finish keyless on a Claude model).
  const { data: keyStatus } = trpc.trustclaw.getAnthropicKeyStatus.useQuery();
  const { data: customData } = trpc.trustclaw.getCustomModels.useQuery();
  // The model already connected for the chosen provider, when re-running setup.
  const connected = customData?.models.find(
    (m) => m.provider === wizardState.provider && m.hasKey,
  );
  const keyAlreadySet =
    wizardState.provider === "anthropic"
      ? (keyStatus?.hasKey ?? false)
      : !!connected;

  const createInstance = trpc.trustclaw.createInstance.useMutation({
    onSuccess: () => {
      void utils.trustclaw.getInstance.invalidate();
      void utils.trustclaw.getPersonalities.invalidate();
    },
  });

  const setAnthropicKey = trpc.trustclaw.setAnthropicApiKey.useMutation({
    onSuccess: () => {
      void utils.trustclaw.getAnthropicKeyStatus.invalidate();
      void utils.trustclaw.getClaudeModels.invalidate();
    },
  });

  const connectProvider = trpc.trustclaw.connectProvider.useMutation({
    onSuccess: () => {
      void utils.trustclaw.getCustomModels.invalidate();
      void utils.trustclaw.getInstance.invalidate();
    },
  });

  const updateModel = trpc.trustclaw.updateSettings.useMutation({
    onSuccess: () => void utils.trustclaw.getInstance.invalidate(),
  });

  // Persists are fire-and-forget (void persistState) - without onError a
  // failed save would silently lose the user's progress.
  const saveState = trpc.trustclaw.saveOnboardingState.useMutation({
    onError: trpcToastOnError,
  });

  const persistState = async (
    nextStep: Step,
    currentWizardState: OnboardingWizardState,
  ) => {
    await saveState.mutateAsync({
      currentStep: nextStep,
      name: currentWizardState.name,
      writingStyle: currentWizardState.writingStyle,
      funWritingStyle: currentWizardState.funWritingStyle,
      personality: currentWizardState.personality,
      emoji: currentWizardState.emoji,
      lore: currentWizardState.lore,
      anthropicModel: currentWizardState.anthropicModel,
    });
  };

  const goToStep = (nextStep: Step) => {
    setStep(nextStep);
    void persistState(nextStep, wizardState);
  };

  const goBack = () => {
    const currentIndex = STEP_ORDER.indexOf(step);
    if (currentIndex > 0) {
      const prevStep = STEP_ORDER[currentIndex - 1]!;
      setStep(prevStep);
      void persistState(prevStep, wizardState);
    }
  };

  const handleModelNext = async () => {
    const { provider } = wizardState;
    const apiKey = wizardState.apiKey.trim();
    try {
      if (!instanceCreated) {
        // The instance bakes identity/soul prompts from onboardingState, so
        // the state write must COMMIT first - the per-step persists are
        // fire-and-forget and can lose the race on slow connections.
        await persistState("model", wizardState);
        await createInstance.mutateAsync({
          anthropicModel: wizardState.anthropicModel,
        });
        setInstanceCreated(true);
      }
      // Keys are checked with the provider before they are saved. Returning to
      // this step with one already saved keeps it and only syncs the model.
      if (provider === "anthropic" || provider === "company") {
        if (provider === "anthropic" && apiKey) {
          await setAnthropicKey.mutateAsync({ apiKey });
        }
        await updateModel.mutateAsync({
          anthropicModel: wizardState.anthropicModel,
        });
      } else if (apiKey) {
        await connectProvider.mutateAsync({ provider, apiKey });
      } else if (connected) {
        await updateModel.mutateAsync({ anthropicModel: connected.modelId });
      }
      setWizardState((prev) => ({ ...prev, apiKey: "" }));
      goToStep("integrations");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  // "Add it later": the agent exists but can't answer until a key is added
  // (useSetupNotices says so). If the instance already exists, skipping moves
  // on without touching its model.
  const handleModelSkip = async () => {
    try {
      if (!instanceCreated) {
        const nextState: OnboardingWizardState = {
          ...wizardState,
          anthropicModel: DEFAULT_MODEL,
          provider: "anthropic",
          apiKey: "",
        };
        // Commit the wizard state before the instance bakes prompts from it.
        await persistState("model", nextState);
        await createInstance.mutateAsync({ anthropicModel: DEFAULT_MODEL });
        setInstanceCreated(true);
        setWizardState(nextState);
        setStep("integrations");
        void persistState("integrations", nextState);
        return;
      }
      goToStep("integrations");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleComplete = () => {
    onComplete();
  };

  // A persisted currentStep of "telegram" on a deployment without a bot would
  // render nothing forever - finish onboarding instead (fires once).
  const autoCompletedRef = useRef(false);
  useEffect(() => {
    if (
      step === "telegram" &&
      statusData &&
      !statusData.telegramConfigured &&
      !autoCompletedRef.current
    ) {
      autoCompletedRef.current = true;
      onComplete();
    }
  }, [step, statusData, onComplete]);

  const writingStyleItem = wizardState.writingStyle
    ? (WRITING_STYLE_ITEM_MAP[wizardState.writingStyle] ?? null)
    : null;

  const personalityOutfit = wizardState.personality
    ? (PERSONALITY_OUTFIT_MAP[wizardState.personality] ?? null)
    : null;

  const checkingKey = setAnthropicKey.isPending || connectProvider.isPending;
  if (createInstance.isPending || checkingKey) {
    return (
      <div className="flex h-full items-start justify-center p-4 pt-12 md:pt-20">
        <div className="w-full max-w-lg">
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="visible"
            exit="hidden"
            className="space-y-6 text-center"
          >
            <motion.div variants={itemVariants}>
              <Spinner className="text-primary mx-auto size-10" />
              <h2 className="mt-4 text-xl font-semibold tracking-tight">
                Setting things up...
              </h2>
              <p className="text-muted-foreground mt-1 text-sm">
                {checkingKey ? "Checking your key" : "Creating your agent"}
              </p>
            </motion.div>
          </motion.div>
        </div>
      </div>
    );
  }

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
              provider={wizardState.provider}
              onProviderChange={(provider) =>
                setWizardState((prev) => ({
                  ...prev,
                  provider,
                  apiKey: "",
                  anthropicModel:
                    provider === "anthropic"
                      ? DEFAULT_MODEL
                      : prev.anthropicModel,
                }))
              }
              model={wizardState.anthropicModel}
              onModelChange={(value) => {
                const model = onboardingModelSchema.safeParse(value);
                if (!model.success) return;
                setWizardState((prev) => ({
                  ...prev,
                  anthropicModel: model.data,
                }));
              }}
              apiKey={wizardState.apiKey}
              onApiKeyChange={(apiKey) =>
                setWizardState((prev) => ({ ...prev, apiKey }))
              }
              keyAlreadySet={keyAlreadySet}
              saving={
                createInstance.isPending ||
                updateModel.isPending ||
                setAnthropicKey.isPending ||
                connectProvider.isPending
              }
              onNext={() => void handleModelNext()}
              onBack={goBack}
              onSkip={() => void handleModelSkip()}
            />
          )}

          {step === "integrations" && instanceCreated && (
            <ErrorBoundary>
              <IntegrationsStep
                key="integrations"
                onNext={() =>
                  telegramConfigured ? goToStep("telegram") : handleComplete()
                }
                onBack={goBack}
                onSkip={() =>
                  telegramConfigured ? goToStep("telegram") : handleComplete()
                }
              />
            </ErrorBoundary>
          )}

          {step === "telegram" && telegramConfigured && (
            <TelegramStep
              key="telegram"
              onBack={goBack}
              onSkip={() => {
                void handleComplete();
              }}
              onComplete={() => void handleComplete()}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
