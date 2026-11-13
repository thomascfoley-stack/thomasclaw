"use client";

import { useState } from "react";
import { CheckCircle2, Zap } from "lucide-react";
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
import { setHydraApiKeyInput } from "~/server/api/routers/trustclaw/setHydraApiKey.schema";
import { HydraApiKeySettingsSkeleton } from "./hydra-api-key-settings.skeleton";
import { UnsavedHint } from "./unsaved-hint";

export function HydraApiKeySettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getHydraKeyStatus.useQuery();
  const [apiKey, setApiKey] = useState("");
  const [database, setDatabase] = useState("");
  const [editing, setEditing] = useState(false);

  const setKey = trpc.trustclaw.setHydraApiKey.useMutation({
    onSuccess: () => {
      showSuccessToast("HydraDB API key saved");
      setApiKey("");
      setDatabase("");
      setEditing(false);
      void utils.trustclaw.getHydraKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  const clearKey = trpc.trustclaw.clearHydraApiKey.useMutation({
    onSuccess: () => {
      showSuccessToast("HydraDB API key removed");
      void utils.trustclaw.getHydraKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  const hasKey = !!data?.hasKey;
  const isBusy = setKey.isPending || clearKey.isPending || isLoading;
  const parsed = setHydraApiKeyInput.safeParse({ apiKey, database });
  const canSave = parsed.success && !isBusy;
  const showInput = editing || !hasKey;
  const dirty = apiKey.trim().length > 0 || database.trim().length > 0;

  const save = async () => {
    if (!parsed.success || isBusy) return;
    try {
      await setKey.mutateAsync(parsed.data);
    } catch {
      return;
    }
  };

  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !canSave) return;
    e.preventDefault();
    void save();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Zap className="h-4 w-4" />
          HydraDB API key
        </CardTitle>
        <CardDescription>
          Ultra Agent runs use your own HydraDB key and database as their shared
          record. The key is validated with HydraDB before saving and stored
          encrypted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <ErrorDisplay
            message="Failed to load your HydraDB key status"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        )}
        {!error && isLoading && <HydraApiKeySettingsSkeleton />}
        {!error && !isLoading && hasKey && !editing && (
          <div className="bg-muted/30 flex flex-col gap-2 rounded-md border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
              <span className="shrink-0 font-medium">Connected</span>
              <span className="text-muted-foreground truncate">
                {[data?.keyHint, data?.database].filter(Boolean).join(" · ")}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDatabase(data?.database ?? "");
                  setEditing(true);
                }}
                disabled={isBusy}
              >
                Replace
              </Button>
              <AlertDialog
                title="Remove your HydraDB key?"
                description="Ultra Agent can't be turned on until you add a key again. Your conversations, memory and settings are kept."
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
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="hydra-api-key">API key</Label>
                <Input
                  id="hydra-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  onKeyDown={onEnter}
                  disabled={isBusy}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="hydra-database">Database</Label>
                <Input
                  id="hydra-database"
                  type="text"
                  autoComplete="off"
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                  onKeyDown={onEnter}
                  disabled={isBusy}
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              The database must be one this key can reach.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!canSave} onClick={() => void save()}>
                {setKey.isPending ? (
                  <>
                    <Spinner className="mr-2" />
                    Validating…
                  </>
                ) : (
                  "Save"
                )}
              </Button>
              {hasKey && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setApiKey("");
                    setDatabase("");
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
      </CardContent>
    </Card>
  );
}
