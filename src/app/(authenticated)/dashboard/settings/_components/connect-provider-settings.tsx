"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Spinner } from "~/components/ui/spinner";
import {
  CONNECTABLE_PROVIDERS,
  MIN_PROVIDER_KEY_LENGTH,
  type ConnectableProvider,
} from "~/server/api/routers/trustclaw/connectProvider.schema";

// One key and you're chatting: the model is picked for you. Anything more
// specific goes in under Custom models.
export function ConnectProviderSettings() {
  const utils = trpc.useUtils();
  const [provider, setProvider] = useState<ConnectableProvider>("openai");
  const [apiKey, setApiKey] = useState("");

  const connect = trpc.trustclaw.connectProvider.useMutation({
    onSuccess: ({ label }) => {
      showSuccessToast(`Connected. Your agent now runs on ${label}.`);
      setApiKey("");
      void utils.trustclaw.getCustomModels.invalidate();
      void utils.trustclaw.getInstance.invalidate();
    },
    onError: trpcToastOnError,
  });

  const chosen =
    CONNECTABLE_PROVIDERS.find((p) => p.id === provider) ??
    CONNECTABLE_PROVIDERS[0];
  const canSave =
    apiKey.trim().length >= MIN_PROVIDER_KEY_LENGTH && !connect.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4" />
          OpenAI, DeepSeek, Kimi or Gemini key
        </CardTitle>
        <CardDescription>
          Paste a key and your agent switches to that provider&apos;s newest
          main model. Usage is billed to your account there.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) connect.mutate({ provider, apiKey: apiKey.trim() });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-2">
              <Label htmlFor="connect-provider-select">Provider</Label>
              <Select
                value={provider}
                onValueChange={(value) => {
                  const next = CONNECTABLE_PROVIDERS.find(
                    (p) => p.id === value,
                  );
                  if (next) setProvider(next.id);
                }}
                disabled={connect.isPending}
              >
                <SelectTrigger id="connect-provider-select" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONNECTABLE_PROVIDERS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="connect-provider-key">
                Your {chosen.company} key
              </Label>
              <Input
                id="connect-provider-key"
                type="password"
                autoComplete="off"
                placeholder="Paste it here"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={connect.isPending}
              />
            </div>
          </div>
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
          <Button type="submit" disabled={!canSave}>
            {connect.isPending ? (
              <>
                <Spinner className="mr-2" />
                Checking…
              </>
            ) : (
              "Connect"
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
