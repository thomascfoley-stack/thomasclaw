"use client";

import { ComposioApiKeySettingsSkeleton } from "./composio-api-key-settings.skeleton";
import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, KeyRound } from "lucide-react";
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
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorDisplay } from "~/components/core/error-display";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { Spinner } from "~/components/ui/spinner";
import { UnsavedHint } from "./unsaved-hint";

export function ComposioApiKeySettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getComposioKeyStatus.useQuery();
  const [apiKey, setApiKey] = useState("");
  const [editing, setEditing] = useState(false);

  const setKey = trpc.trustclaw.setComposioApiKey.useMutation({
    onSuccess: () => {
      showSuccessToast("Composio API key saved");
      setApiKey("");
      setEditing(false);
      void utils.trustclaw.getComposioKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  const clearKey = trpc.trustclaw.clearComposioApiKey.useMutation({
    onSuccess: () => {
      showSuccessToast("Composio API key removed");
      void utils.trustclaw.getComposioKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  // The card manages the user's OWN key; shared-platform mode (tools on the
  // house key) renders its own state below instead of a fake "Connected".
  const hasKey = !!data?.byoKey;
  const onSharedKey = !!data?.shared;
  const isBusy = setKey.isPending || clearKey.isPending || isLoading;
  const canSave = apiKey.trim().length >= 8 && !isBusy;

  const coveredByShared = !hasKey && onSharedKey;
  const showInput = editing || (!hasKey && !coveredByShared);
  const dirty = apiKey.trim().length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4" />
          Tools (Composio)
        </CardTitle>
        <CardDescription>
          {onSharedKey
            ? "Your agent's tools already work, no key needed. Your Gmail, Calendar and other connections are private to your account."
            : "Composio connects your agent to Gmail, Calendar and other apps. Add your Composio API key to turn tools on."}{" "}
          <Link
            href="/dashboard/toolkits"
            className="text-primary underline-offset-4 hover:underline"
          >
            Connect and manage apps
          </Link>
          . Keys come from your{" "}
          <a
            href="https://app.composio.dev/developers"
            target="_blank"
            rel="noreferrer noopener"
            className="text-primary underline-offset-4 hover:underline"
          >
            Composio developer dashboard
          </a>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* A failed status fetch must not render the "no key yet" input - the
            key may exist. Show the failure and let the user retry. */}
        {error && (
          <ErrorDisplay
            message="Failed to load your Composio key status"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        )}
        {!error && isLoading && <ComposioApiKeySettingsSkeleton />}
        {!error && !isLoading && onSharedKey && !editing && (
          <div className="bg-muted/30 flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
            <span className="font-medium">Tools active</span>
            <span className="text-muted-foreground">
              on the shared key, connections private to you
            </span>
          </div>
        )}
        {!error && !isLoading && hasKey && !editing && (
          <div className="bg-muted/30 flex flex-col gap-2 rounded-md border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
              <span className="shrink-0 font-medium">Connected</span>
              <span className="text-muted-foreground truncate font-mono">
                {data?.maskedKey}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(true)}
                disabled={isBusy}
              >
                Replace
              </Button>
              <AlertDialog
                title="Remove your Composio key?"
                description="Every tool and integration stops working until you add a key again. Connected accounts are kept."
                confirmLabel="Remove key"
                onConfirm={async () => {
                  await clearKey.mutateAsync();
                }}
                isPending={clearKey.isPending}
                trigger={
                  <Button variant="ghost" size="sm" disabled={isBusy}>
                    {clearKey.isPending ? <Spinner /> : "Remove"}
                  </Button>
                }
              />
            </div>
          </div>
        )}

        {!error && !isLoading && showInput && (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="composio-api-key">API key</Label>
              <Input
                id="composio-api-key"
                type="password"
                autoComplete="off"
                placeholder="ak_…"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSave) {
                    e.preventDefault();
                    void setKey.mutateAsync({ apiKey: apiKey.trim() });
                  }
                }}
                disabled={isBusy}
              />
              <p className="text-muted-foreground text-xs">
                We validate the key with Composio before saving it. Stored
                encrypted.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                disabled={!canSave}
                onClick={() =>
                  void setKey.mutateAsync({ apiKey: apiKey.trim() })
                }
              >
                {setKey.isPending ? (
                  <>
                    <Spinner className="mr-2" />
                    Validating…
                  </>
                ) : (
                  "Save"
                )}
              </Button>
              {(hasKey || coveredByShared) && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setApiKey("");
                  }}
                  disabled={isBusy}
                >
                  Cancel
                </Button>
              )}
              <UnsavedHint show={dirty && !setKey.isPending} />
            </div>
          </div>
        )}

        {!error && !isLoading && coveredByShared && !editing && (
          <Button
            variant="outline"
            size="sm"
            className="h-11 sm:h-9"
            onClick={() => setEditing(true)}
          >
            Use my own key
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
