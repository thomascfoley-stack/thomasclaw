"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { trpc } from "~/clients/trpc";
import {
  parseTrpcError,
  redirectToLoginOnUnauthorized,
} from "~/clients/trpc/errors";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { StepLayout, itemVariants } from "./step-layout";

const MIN_KEY_LENGTH = 8;

interface ComposioKeyStepProps {
  onBack: () => void;
  onSkip: () => void;
  finishing: boolean;
}

// Connecting an app needs the user's own Composio key. Once it is saved,
// IntegrationsStep shows the apps in place of this.
export function ComposioKeyStep({
  onBack,
  onSkip,
  finishing,
}: ComposioKeyStepProps) {
  const utils = trpc.useUtils();
  const [apiKey, setApiKey] = useState("");

  const setKey = trpc.trustclaw.setComposioApiKey.useMutation({
    onSuccess: async () => {
      void utils.trustclaw.getComposioKeyStatus.invalidate();
      await utils.trustclaw.getIntegrationAuthLinks.invalidate();
    },
    onError: redirectToLoginOnUnauthorized,
  });
  const canSave = apiKey.trim().length >= MIN_KEY_LENGTH;
  const save = () => setKey.mutate({ apiKey: apiKey.trim() });

  return (
    <StepLayout
      title="Connect my tools!"
      subtitle="Gmail, Slack, GitHub and 500+ more, through your own Composio account"
      onNext={save}
      nextLabel={setKey.isPending ? "Checking your key" : undefined}
      nextDisabled={!canSave}
      onBack={onBack}
      onSkip={onSkip}
      skipLabel="Add it later"
      busy={setKey.isPending || finishing}
    >
      <motion.div variants={itemVariants} className="space-y-2">
        <Label htmlFor="onboarding-composio-key">Your Composio key</Label>
        <Input
          id="onboarding-composio-key"
          type="password"
          autoComplete="off"
          placeholder="Paste it here"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            setKey.reset();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canSave && !setKey.isPending) {
              e.preventDefault();
              save();
            }
          }}
          disabled={setKey.isPending || finishing}
        />
        <p className="text-muted-foreground text-xs">
          Don&apos;t have one?{" "}
          <a
            href="https://app.composio.dev/developers"
            target="_blank"
            rel="noreferrer noopener"
            className="text-primary underline-offset-4 hover:underline"
          >
            Make a key at Composio
          </a>
          . We check it, then store it encrypted. Chat works without it.
        </p>
        {setKey.error && (
          <p role="alert" className="text-destructive text-sm">
            {parseTrpcError(setKey.error).title}
          </p>
        )}
      </motion.div>
    </StepLayout>
  );
}
