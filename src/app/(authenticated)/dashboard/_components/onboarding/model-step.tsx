"use client";

import { motion } from "framer-motion";
import { cn } from "~/lib/utils";
import type { z } from "zod";
import { trpc } from "~/clients/trpc";
import { onboardingModelSchema } from "~/server/api/routers/trustclaw/createInstance.schema";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { StepLayout, itemVariants } from "./step-layout";
import { ModelGridSkeleton } from "./model-step.skeleton";

type OnboardingModel = z.infer<typeof onboardingModelSchema>;

interface ModelStepProps {
  value: OnboardingModel;
  onChange: (model: OnboardingModel) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  keyAlreadySet?: boolean;
  saving?: boolean;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

interface ModelOption {
  value: OnboardingModel;
  label: string;
  description: string;
  cost: string;
}

function ModelGrid({
  options,
  value,
  onSelect,
}: {
  options: readonly ModelOption[];
  value: OnboardingModel;
  onSelect: (model: OnboardingModel) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3">
      {options.map((model) => (
        <button
          key={model.value}
          onClick={() => onSelect(model.value)}
          className={cn(
            "duration-fast ease-out-quad flex min-h-[44px] items-center justify-between rounded-lg border p-4 text-left transition-all",
            value === model.value
              ? "border-primary ring-primary ring-2"
              : "border-border hover:border-primary/50",
          )}
        >
          <div>
            <p className="text-sm font-medium">{model.label}</p>
            <p className="text-muted-foreground text-xs">{model.description}</p>
          </div>
          <span className="text-muted-foreground text-sm font-medium">
            {model.cost}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ModelStep({
  value,
  onChange,
  apiKey,
  onApiKeyChange,
  keyAlreadySet = false,
  saving = false,
  onNext,
  onBack,
  onSkip,
}: ModelStepProps) {
  const {
    data: claudeData,
    isLoading: claudeLoading,
    error: claudeError,
    refetch: refetchClaude,
  } = trpc.trustclaw.getClaudeModels.useQuery();
  const {
    data: houseData,
    isLoading: houseLoading,
    error: houseError,
    refetch: refetchHouse,
  } = trpc.trustclaw.getHouseModels.useQuery();
  // Company models: empty for anyone who isn't a company member.
  const {
    data: companyData,
    error: companyError,
    refetch: refetchCompany,
  } = trpc.trustclaw.getCompanyModels.useQuery();
  const company = companyData?.company ?? null;
  const companyModels = companyData?.models ?? [];

  const handleModelChange = (val: string) => {
    const model = onboardingModelSchema.safeParse(val);
    if (!model.success) return;
    onChange(model.data);
  };

  const isHouse = value.startsWith("house/");
  const isClaude = !value.includes("/");
  // A company member without a key of their own runs Claude on the company's.
  const claudeOnCompanyKey = claudeData?.keySource === "company";
  const keyOk = apiKey.trim().length >= 20;
  const nextDisabled =
    saving || (isClaude && !claudeOnCompanyKey && !keyAlreadySet && !keyOk);

  return (
    <StepLayout
      title="Choose my brain!"
      subtitle="Free house models work instantly - or bring your own Anthropic key for Claude"
      onNext={onNext}
      onBack={onBack}
      onSkip={onSkip}
      skipLabel="Skip - start free"
      nextDisabled={nextDisabled}
    >
      <motion.div variants={itemVariants} className="space-y-2 text-left">
        <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          Free - no key needed
        </p>
        {houseLoading ? (
          <ModelGridSkeleton />
        ) : houseError ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-destructive">
              Couldn&apos;t load the free models.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refetchHouse()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <ModelGrid
            options={houseData?.models ?? []}
            value={value}
            onSelect={handleModelChange}
          />
        )}
      </motion.div>

      {/* Only company members get this section; until the list loads we
          can't tell, so there is no skeleton for it. */}
      {companyError ? (
        <motion.div
          variants={itemVariants}
          className="flex items-center gap-2 text-left text-sm"
        >
          <span className="text-destructive">
            Couldn&apos;t load the company models.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refetchCompany()}
          >
            Try again
          </Button>
        </motion.div>
      ) : company && companyModels.length > 0 ? (
        <motion.div variants={itemVariants} className="space-y-2 text-left">
          <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            On the {company} key - no key needed
          </p>
          <ModelGrid
            options={companyModels}
            value={value}
            onSelect={handleModelChange}
          />
        </motion.div>
      ) : null}

      <motion.div variants={itemVariants} className="space-y-2 text-left">
        <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          {claudeOnCompanyKey
            ? `Claude - on the ${claudeData?.keyLabel ?? "company key"}`
            : "Claude - bring your own key"}
        </p>
        {claudeLoading ? (
          <ModelGridSkeleton />
        ) : claudeError ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-destructive">
              Couldn&apos;t load the Claude models.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refetchClaude()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <ModelGrid
            options={claudeData?.models ?? []}
            value={value}
            onSelect={handleModelChange}
          />
        )}
      </motion.div>

      {isHouse ? (
        <motion.div variants={itemVariants} className="text-left">
          <p className="text-muted-foreground text-xs">
            No API key needed - this one runs on the house. You can add an
            Anthropic key later in Settings to unlock the Claude models.
          </p>
        </motion.div>
      ) : !isClaude || claudeOnCompanyKey ? (
        <motion.div variants={itemVariants} className="text-left">
          <p className="text-muted-foreground text-xs">
            No API key needed - this one runs on the company&apos;s key. You can
            add your own Anthropic key later in Settings; Claude then runs on
            yours.
          </p>
        </motion.div>
      ) : (
        <motion.div variants={itemVariants} className="space-y-2 text-left">
          <Label htmlFor="onboarding-anthropic-key">
            Your Anthropic API key
          </Label>
          <Input
            id="onboarding-anthropic-key"
            type="password"
            autoComplete="off"
            placeholder={keyAlreadySet ? "•••• already saved" : "sk-ant-…"}
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Your Claude usage bills to your own account. Grab a key from the{" "}
            <a
              href="https://console.anthropic.com/settings/keys"
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-4 hover:underline"
            >
              Anthropic console
            </a>
            . We validate it before continuing. Stored encrypted (AES-256-GCM);
            only this instance can read it.
          </p>
        </motion.div>
      )}
    </StepLayout>
  );
}
