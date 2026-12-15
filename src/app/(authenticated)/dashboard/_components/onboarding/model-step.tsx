"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { trpc } from "~/clients/trpc";
import {
  parseTrpcError,
  redirectToLoginOnUnauthorized,
} from "~/clients/trpc/errors";
import { cn } from "~/lib/utils";
import {
  CONNECTABLE_PROVIDERS,
  MIN_PROVIDER_KEY_LENGTH,
  OTHER_PROVIDERS,
  type OtherProvider,
} from "~/server/api/routers/trustclaw/connectProvider.schema";
import { DEFAULT_MODEL } from "~/server/api/routers/trustclaw/createInstance.schema";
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

const BRAINS = [
  ...CONNECTABLE_PROVIDERS,
  {
    id: "anthropic",
    name: "Claude",
    company: "Anthropic",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  { id: "other", name: "Other" },
] as const;

type Brain = (typeof BRAINS)[number]["id"];

interface ModelStepProps {
  // Creates the agent if this is its first time through: keys belong to it.
  ensureAgent: () => Promise<void>;
  onNext: () => void;
  onBack: () => void;
}

export function ModelStep({ ensureAgent, onNext, onBack }: ModelStepProps) {
  const utils = trpc.useUtils();
  const { data: instanceData } = trpc.trustclaw.getInstance.useQuery();
  const { data: claudeKey } = trpc.trustclaw.getAnthropicKeyStatus.useQuery();
  const { data: customData } = trpc.trustclaw.getCustomModels.useQuery();

  const [picked, setPicked] = useState<Brain | null>(null);
  const [service, setService] = useState<OtherProvider>("openrouter");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // On a re-run: what the agent runs on now, if that has its key.
  const keyed = customData?.models.filter((m) => m.hasKey) ?? [];
  const hasClaudeKey = !!claudeKey?.hasKey || !!claudeKey?.companyKey;
  const currentModel = instanceData?.instance?.anthropicModel;
  const currentProvider = keyed.find(
    (m) => m.modelId === currentModel,
  )?.provider;
  const current: Brain | null = currentProvider
    ? (BRAINS.find((b) => b.id === currentProvider)?.id ?? "other")
    : hasClaudeKey && currentModel?.startsWith("claude-")
      ? "anthropic"
      : null;

  const brain = picked ?? current;
  // A model to go on with when no new key is typed.
  const savedModel =
    brain === current
      ? currentModel
      : brain === "anthropic"
        ? hasClaudeKey && DEFAULT_MODEL
        : keyed.find((m) => m.provider === brain)?.modelId;

  const other = OTHER_PROVIDERS.find((p) => p.id === service);
  const source = brain === "other" ? other : BRAINS.find((b) => b.id === brain);

  const key = apiKey.trim();
  const canConnect =
    key.length >= MIN_PROVIDER_KEY_LENGTH &&
    (brain !== "other" || model.trim().length > 0);
  const canContinue = !!brain && !saving && (key ? canConnect : !!savedModel);

  const updateModel = trpc.trustclaw.updateSettings.useMutation();
  const setClaudeKey = trpc.trustclaw.setAnthropicApiKey.useMutation();
  const connectProvider = trpc.trustclaw.connectProvider.useMutation();

  // Each key is checked with its provider before it is saved.
  const connect = async () => {
    if (!key) {
      if (savedModel && savedModel !== currentModel) {
        await updateModel.mutateAsync({ anthropicModel: savedModel });
      }
    } else if (brain === "anthropic") {
      await setClaudeKey.mutateAsync({ apiKey: key });
      if (!currentModel?.startsWith("claude-")) {
        await updateModel.mutateAsync({ anthropicModel: DEFAULT_MODEL });
      }
    } else if (brain === "other") {
      await connectProvider.mutateAsync({
        provider: service,
        apiKey: key,
        model: model.trim(),
      });
    } else if (brain) {
      await connectProvider.mutateAsync({ provider: brain, apiKey: key });
    }
  };

  const run = async (work: () => Promise<void>) => {
    setError(null);
    setSaving(true);
    try {
      await ensureAgent();
      await work();
      // Refetched before moving on, so coming back shows the choice just made.
      await Promise.all([
        utils.trustclaw.getInstance.invalidate(),
        utils.trustclaw.getAnthropicKeyStatus.invalidate(),
        utils.trustclaw.getCustomModels.invalidate(),
      ]);
      void utils.trustclaw.getClaudeModels.invalidate();
      onNext();
    } catch (err) {
      setError(parseTrpcError(err).title);
      redirectToLoginOnUnauthorized(err);
      setSaving(false);
    }
  };

  const submitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && canContinue) {
      e.preventDefault();
      void run(connect);
    }
  };

  return (
    <StepLayout
      title="Choose my brain!"
      subtitle="I run on your own AI account, so you only pay for what you use"
      onNext={() => void run(connect)}
      onBack={onBack}
      // Without a key the agent exists but can't answer (useSetupNotices).
      onSkip={() => void run(() => Promise.resolve())}
      skipLabel="Add it later"
      nextDisabled={!canContinue}
      nextLabel={saving && key ? "Checking your key" : undefined}
      busy={saving}
    >
      <motion.div
        variants={itemVariants}
        role="radiogroup"
        aria-label="AI provider"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3"
      >
        {BRAINS.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={brain === b.id}
            disabled={saving}
            onClick={() => {
              setPicked(b.id);
              setApiKey("");
              setError(null);
            }}
            className={cn(
              "duration-fast ease-out-quad min-h-[56px] rounded-lg border p-3 text-center text-sm font-medium transition-all",
              brain === b.id
                ? "border-primary ring-primary ring-2"
                : "border-border hover:border-primary/50",
            )}
          >
            {b.name}
          </button>
        ))}
      </motion.div>

      {/* Plain divs from here: a motion child that mounts after the step has
          animated in never leaves its hidden state. */}
      {brain === "other" && (
        <div className="space-y-2">
          <Label htmlFor="onboarding-ai-service">Service</Label>
          <Select
            value={service}
            onValueChange={(value) => {
              const next = OTHER_PROVIDERS.find((p) => p.id === value);
              if (!next) return;
              setService(next.id);
              setApiKey("");
              setModel("");
              setError(null);
            }}
            disabled={saving}
          >
            <SelectTrigger id="onboarding-ai-service" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OTHER_PROVIDERS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {source && "keysUrl" in source && (
        <div className="space-y-2">
          <Label htmlFor="onboarding-ai-key">Your {source.name} key</Label>
          <Input
            id="onboarding-ai-key"
            type="password"
            autoComplete="off"
            placeholder={savedModel ? "•••• already saved" : "Paste it here"}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              setError(null);
            }}
            onKeyDown={submitOnEnter}
            disabled={saving}
          />
          <p className="text-muted-foreground text-xs">
            Don&apos;t have one?{" "}
            <a
              href={source.keysUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-4 hover:underline"
            >
              Make a key at {source.company}
            </a>
            . We check it, then store it encrypted.
          </p>
        </div>
      )}

      {brain === "other" && other && (
        <div className="space-y-2">
          <Label htmlFor="onboarding-ai-model">Model name</Label>
          <Input
            id="onboarding-ai-model"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={80}
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setError(null);
            }}
            onKeyDown={submitOnEnter}
            disabled={saving}
          />
          <p className="text-muted-foreground text-xs">
            Copy it from{" "}
            <a
              href={other.modelsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-4 hover:underline"
            >
              {other.company}&apos;s model list
            </a>
            .
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </StepLayout>
  );
}
