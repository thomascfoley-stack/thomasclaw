"use client";

import { motion } from "framer-motion";
import { cn } from "~/lib/utils";
import { trpc } from "~/clients/trpc";
import {
  CONNECTABLE_PROVIDERS,
  type ConnectableProvider,
} from "~/server/api/routers/trustclaw/connectProvider.schema";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { StepLayout, itemVariants } from "./step-layout";

// Claude and the one-key providers, plus the company's own models for its
// members ("company" needs no key).
export type BrainProvider = "anthropic" | "company" | ConnectableProvider;

const PROVIDERS = [
  {
    id: "anthropic",
    name: "Claude",
    company: "Anthropic",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  ...CONNECTABLE_PROVIDERS,
] as const;

const MIN_KEY_LENGTH = 20;

interface ModelStepProps {
  provider: BrainProvider;
  onProviderChange: (provider: BrainProvider) => void;
  // A Claude or company model id; the other providers pick their own.
  model: string;
  onModelChange: (model: string) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  // The chosen provider already has a saved key.
  keyAlreadySet: boolean;
  saving: boolean;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

export function ModelStep({
  provider,
  onProviderChange,
  model,
  onModelChange,
  apiKey,
  onApiKeyChange,
  keyAlreadySet,
  saving,
  onNext,
  onBack,
  onSkip,
}: ModelStepProps) {
  const claude = trpc.trustclaw.getClaudeModels.useQuery();
  // Empty for anyone who isn't a company member.
  const { data: companyData } = trpc.trustclaw.getCompanyModels.useQuery();
  const companyModels = companyData?.models ?? [];

  const claudeOnCompanyKey = claude.data?.keySource === "company";
  const needsKey =
    provider !== "company" && !(provider === "anthropic" && claudeOnCompanyKey);
  const chosen = PROVIDERS.find((p) => p.id === provider);
  const models =
    provider === "anthropic"
      ? (claude.data?.models ?? [])
      : provider === "company"
        ? companyModels
        : [];

  return (
    <StepLayout
      title="Choose my brain!"
      subtitle="I run on your own AI account, so you only pay for what you use"
      onNext={onNext}
      onBack={onBack}
      onSkip={onSkip}
      skipLabel="Add it later"
      nextDisabled={
        saving ||
        (needsKey && !keyAlreadySet && apiKey.trim().length < MIN_KEY_LENGTH)
      }
    >
      <motion.div
        variants={itemVariants}
        role="radiogroup"
        aria-label="AI provider"
        className="grid grid-cols-2 gap-3 text-left sm:grid-cols-3"
      >
        {PROVIDERS.map((p) => (
          <ProviderButton
            key={p.id}
            name={p.name}
            company={p.company}
            selected={provider === p.id}
            onSelect={() => onProviderChange(p.id)}
          />
        ))}
        {companyData?.company && companyModels.length > 0 && (
          <ProviderButton
            name={companyData.company}
            company="No key needed"
            selected={provider === "company"}
            onSelect={() => {
              onProviderChange("company");
              const first = companyModels[0];
              if (first) onModelChange(first.value);
            }}
          />
        )}
      </motion.div>

      {needsKey && chosen && (
        <motion.div variants={itemVariants} className="space-y-2 text-left">
          <Label htmlFor="onboarding-ai-key">Your {chosen.company} key</Label>
          <Input
            id="onboarding-ai-key"
            type="password"
            autoComplete="off"
            placeholder={keyAlreadySet ? "•••• already saved" : "Paste it here"}
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Don&apos;t have one?{" "}
            <a
              href={chosen.keysUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-4 hover:underline"
            >
              Make a key at {chosen.company}
            </a>
            . We check it, then store it encrypted.
          </p>
        </motion.div>
      )}

      {claude.error && provider === "anthropic" ? (
        <motion.div
          variants={itemVariants}
          className="flex items-center gap-2 text-left text-sm"
        >
          <span className="text-destructive">
            Couldn&apos;t load the Claude models.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void claude.refetch()}
          >
            Try again
          </Button>
        </motion.div>
      ) : (
        models.length > 0 && (
          <motion.div variants={itemVariants} className="space-y-2 text-left">
            <Label htmlFor="onboarding-model">Model</Label>
            <Select value={model} onValueChange={onModelChange}>
              <SelectTrigger id="onboarding-model" className="w-full">
                <SelectValue placeholder="Pick a model" />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    <span>{m.label}</span>
                    <span className="text-muted-foreground ml-2">
                      {m.description} · {m.cost}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </motion.div>
        )
      )}
    </StepLayout>
  );
}

function ProviderButton({
  name,
  company,
  selected,
  onSelect,
}: {
  name: string;
  company: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "duration-fast ease-out-quad min-h-[44px] rounded-lg border p-3 text-left transition-all",
        selected
          ? "border-primary ring-primary ring-2"
          : "border-border hover:border-primary/50",
      )}
    >
      <span className="block text-sm font-medium">{name}</span>
      <span className="text-muted-foreground block text-xs">{company}</span>
    </button>
  );
}
