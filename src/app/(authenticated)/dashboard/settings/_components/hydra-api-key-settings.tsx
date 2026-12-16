"use client";

import { useState } from "react";
import { CheckCircle2, TriangleAlert, Zap } from "lucide-react";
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
import { HydraCopyChoice } from "./hydra-copy-choice";
import { HydraCopyState, isCopying } from "./hydra-copy-state";
import { UnsavedHint } from "./unsaved-hint";

const COPYING_REFRESH_MS = 5_000;
const COPY_STAYS =
  "Otherwise it stays as it is, even when you delete things here later.";

// A copy that should have been deleted and is still in their HydraDB.
type Left = { collection: string; database: string };

export function HydraApiKeySettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getHydraKeyStatus.useQuery(undefined, {
      refetchInterval: (query) =>
        isCopying(query.state.data?.copy ?? null) ? COPYING_REFRESH_MS : false,
    });
  // Ultra Agent is only for the team building it (ultra-agent-toggle.tsx).
  const { data: company } = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const [apiKey, setApiKey] = useState("");
  const [database, setDatabase] = useState("");
  const [editing, setEditing] = useState(false);
  const [deleteCopy, setDeleteCopy] = useState(false);
  const [left, setLeft] = useState<Left | null>(null);

  const noteLeft = ({ leftCollection }: { leftCollection: string | null }) =>
    setLeft(
      leftCollection && data?.database
        ? { collection: leftCollection, database: data.database }
        : null,
    );

  const closeForm = () => {
    setApiKey("");
    setDatabase("");
    setDeleteCopy(false);
    setEditing(false);
  };

  const setKey = trpc.trustclaw.setHydraApiKey.useMutation({
    onSuccess: (result) => {
      showSuccessToast("HydraDB API key saved");
      noteLeft(result);
      closeForm();
      void utils.trustclaw.getHydraKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  const clearKey = trpc.trustclaw.clearHydraApiKey.useMutation({
    onSuccess: (result) => {
      showSuccessToast(
        copiesMemory ? "HydraDB disconnected" : "HydraDB API key removed",
      );
      noteLeft(result);
      closeForm();
      void utils.trustclaw.getHydraKeyStatus.invalidate();
    },
    onError: trpcToastOnError,
  });

  const startCopy = trpc.trustclaw.startHydraCopy.useMutation({
    onSettled: () => void utils.trustclaw.getHydraKeyStatus.invalidate(),
    onError: trpcToastOnError,
  });

  const copiesMemory = !!data?.copiesMemory;
  const copyOn = !!data?.copyOn;
  const ultraAgent = !copiesMemory || !!company?.member;
  const hasKey = !!data?.hasKey;
  const isBusy =
    setKey.isPending || clearKey.isPending || startCopy.isPending || isLoading;
  const parsed = setHydraApiKeyInput.safeParse({ apiKey, database });
  const canSave = parsed.success && !isBusy;
  const showInput = editing || !hasKey;
  const dirty = apiKey.trim().length > 0 || database.trim().length > 0;
  // Their copy stays behind in the old database.
  const oldDatabase =
    copyOn && editing && database.trim() && data?.database
      ? database.trim() !== data.database && data.database
      : null;

  const save = async () => {
    if (!parsed.success || isBusy) return;
    try {
      await setKey.mutateAsync({
        ...parsed.data,
        copyMemory: copiesMemory,
        deleteOldCopy: !!oldDatabase && deleteCopy,
      });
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
          {copiesMemory ? "Your own HydraDB" : "HydraDB API key"}
        </CardTitle>
        <CardDescription>
          {copiesMemory
            ? `Optional. Your memory is always saved here. With your own HydraDB it is copied there too, and searches also find things by meaning.${ultraAgent ? " Ultra Agent uses the same key." : ""}`
            : "Ultra Agent runs use your own HydraDB key and database as their shared record. The key is validated with HydraDB before saving and stored encrypted."}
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
                  setDeleteCopy(false);
                  setEditing(true);
                }}
                disabled={isBusy}
              >
                Replace
              </Button>
              <AlertDialog
                title={
                  copiesMemory
                    ? "Disconnect your HydraDB?"
                    : "Remove your HydraDB key?"
                }
                description={[
                  copiesMemory &&
                    "Your memory stays here, and searches use only what is here.",
                  ultraAgent &&
                    "Ultra Agent can't be turned on until you add a key again.",
                  !copiesMemory &&
                    "Your conversations, memory and settings are kept.",
                ]
                  .filter(Boolean)
                  .join(" ")}
                confirmLabel={copiesMemory ? "Disconnect" : "Remove key"}
                onConfirm={async () => {
                  await clearKey.mutateAsync({
                    deleteCopy: copyOn && deleteCopy,
                  });
                }}
                isPending={clearKey.isPending}
                onOpenChange={() => setDeleteCopy(false)}
                trigger={
                  <Button variant="ghost" size="sm" disabled={isBusy}>
                    {clearKey.isPending ? (
                      <Spinner />
                    ) : copiesMemory ? (
                      "Disconnect"
                    ) : (
                      "Remove"
                    )}
                  </Button>
                }
              >
                {copyOn && (
                  <HydraCopyChoice
                    label="Also delete the copy in my HydraDB"
                    otherwise={COPY_STAYS}
                    checked={deleteCopy}
                    onChange={setDeleteCopy}
                    disabled={isBusy}
                  />
                )}
              </AlertDialog>
            </div>
          </div>
        )}
        {!error && !isLoading && hasKey && !editing && copyOn && (
          <HydraCopyState copy={data?.copy ?? null} />
        )}
        {!error &&
          !isLoading &&
          hasKey &&
          !editing &&
          copiesMemory &&
          !copyOn && (
            <div className="space-y-3 text-sm">
              <p>
                Your memory isn&apos;t copied there. You saved this key before
                that was possible.
              </p>
              <Button
                variant="outline"
                className="h-11 md:h-9"
                onClick={() => startCopy.mutate()}
                disabled={isBusy}
              >
                {startCopy.isPending && <Spinner className="mr-2" />}
                Copy my memory there too
              </Button>
            </div>
          )}
        {left && (
          <p className="text-muted-foreground flex items-start gap-2 text-sm">
            <TriangleAlert className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              The copy in &quot;{left.database}&quot; couldn&apos;t be deleted.
              To do it yourself, delete the collection {left.collection} in
              HydraDB.
            </span>
          </p>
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
              {copiesMemory &&
                " The key is checked with HydraDB first and stored encrypted."}
            </p>
            {oldDatabase && (
              <HydraCopyChoice
                label={`Also delete the copy in "${oldDatabase}"`}
                otherwise={COPY_STAYS}
                checked={deleteCopy}
                onChange={setDeleteCopy}
                disabled={isBusy}
              />
            )}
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
                <Button variant="ghost" onClick={closeForm} disabled={isBusy}>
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
