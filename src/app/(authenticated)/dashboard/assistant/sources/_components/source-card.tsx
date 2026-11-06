"use client";

import {
  History,
  MessagesSquare,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import {
  ALL_TIME_BACKFILL,
  backfillLabel,
} from "~/server/assistant/sources/sources.schema";
import { CompanyShareSwitch } from "./company-share-switch";

type Source = RouterOutputs["assistant"]["sources"]["list"]["sources"][number];

function statusBadge(source: Source) {
  if (source.status === "revoked")
    return <Badge variant="destructive">Revoked</Badge>;
  if (source.status === "disconnected")
    return <Badge variant="destructive">Removing</Badge>;
  if (source.status === "paused")
    return <Badge variant="outline">Paused</Badge>;
  if (source.syncing) return <Badge variant="secondary">Syncing</Badge>;
  if (source.lastError) return <Badge variant="destructive">Attention</Badge>;
  if (!source.backfillCompletedAt)
    return <Badge variant="secondary">Importing</Badge>;
  return <Badge>Up to date</Badge>;
}

function runLabel(run: Source["recentRuns"][number]): string {
  const parts = [
    `${run.ingested} indexed`,
    `${run.unchanged} unchanged`,
    ...(run.deleted > 0 ? [`${run.deleted} removed`] : []),
    ...(run.failed > 0 ? [`${run.failed} failed`] : []),
    ...(run.shared > 0 ? [`${run.shared} shared`] : []),
  ];
  return parts.join(" · ");
}

// `companyName` is set for employees, who get the company-brain switch.
export function SourceCard({
  source,
  companyName,
}: {
  source: Source;
  companyName: string | null;
}) {
  const utils = trpc.useUtils();
  const invalidate = () => {
    void utils.assistant.sources.list.invalidate();
    void utils.assistant.sources.inventory.invalidate();
  };
  const syncNow = trpc.assistant.sources.syncNow.useMutation({
    onSuccess: invalidate,
  });
  const pause = trpc.assistant.sources.pause.useMutation({
    onSuccess: invalidate,
  });
  const resume = trpc.assistant.sources.resume.useMutation({
    onSuccess: invalidate,
  });
  const remove = trpc.assistant.sources.remove.useMutation({
    onSuccess: invalidate,
  });
  const update = trpc.assistant.sources.update.useMutation({
    onSuccess: invalidate,
  });
  const busy =
    update.isPending ||
    syncNow.isPending ||
    pause.isPending ||
    resume.isPending ||
    remove.isPending;

  const canWiden = source.status === "active" || source.status === "paused";

  const act = async <T,>(work: () => Promise<T>, success: string) => {
    try {
      await work();
      showSuccessToast(success);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{source.label}</CardTitle>
          {statusBadge(source)}
        </div>
        <CardDescription>
          {source.recordCount} item{source.recordCount === 1 ? "" : "s"} indexed
          {source.indexing > 0 ? ` · ${source.indexing} still indexing` : ""}
          {source.pendingDeletes > 0
            ? ` · ${source.pendingDeletes} being removed`
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Last successful sync</dt>
          <dd>
            {source.lastSyncedAt
              ? dayjs(source.lastSyncedAt).fromNow()
              : "never"}
          </dd>
          <dt className="text-muted-foreground">Last attempt</dt>
          <dd>
            {source.lastSyncStartedAt
              ? dayjs(source.lastSyncStartedAt).fromNow()
              : "never"}
          </dd>
          <dt className="text-muted-foreground">History</dt>
          <dd>
            {backfillLabel(source.backfillDays)}
            {source.backfillCompletedAt
              ? ""
              : source.status === "active"
                ? " (import in progress)"
                : ""}
          </dd>
          {source.exclusions.labels.length > 0 ? (
            <>
              <dt className="text-muted-foreground">Skipped labels</dt>
              <dd className="truncate">
                {source.exclusions.labels.join(", ")}
              </dd>
            </>
          ) : null}
          {source.exclusions.allConversations ? (
            <>
              <dt className="text-muted-foreground">Conversations</dt>
              <dd>All, including DMs</dd>
            </>
          ) : source.exclusions.channels.length > 0 ? (
            <>
              <dt className="text-muted-foreground">Channels</dt>
              <dd>{source.exclusions.channels.length} selected</dd>
            </>
          ) : null}
          {source.exclusions.senders.length > 0 ? (
            <>
              <dt className="text-muted-foreground">Skipped senders</dt>
              <dd className="truncate">
                {source.exclusions.senders.join(", ")}
              </dd>
            </>
          ) : null}
        </dl>
        {source.lastError ? (
          <p className="text-destructive text-xs">{source.lastError}</p>
        ) : null}
        {companyName ? (
          <CompanyShareSwitch source={source} companyName={companyName} />
        ) : null}
        {source.recentRuns.length > 0 ? (
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs font-medium">
              Recent syncs
            </p>
            <ul className="space-y-1 text-xs">
              {source.recentRuns.map((run) => (
                <li key={run.id} className="flex flex-col gap-0.5">
                  <span>
                    <span className="font-medium capitalize">{run.status}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {run.trigger} · {dayjs(run.startedAt).fromNow()} ·{" "}
                      {runLabel(run)}
                    </span>
                  </span>
                  {run.error ? (
                    <span className="text-muted-foreground">{run.error}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {source.status === "active" ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy || source.syncing}
            onClick={() =>
              void act(
                () => syncNow.mutateAsync({ sourceId: source.id }),
                "Sync started.",
              )
            }
          >
            {syncNow.isPending ? (
              <Spinner />
            ) : (
              <RefreshCw aria-hidden="true" className="size-4" />
            )}
            Sync now
          </Button>
        ) : null}
        {source.status === "active" ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy}
            onClick={() =>
              void act(
                () => pause.mutateAsync({ sourceId: source.id }),
                "Monitoring paused.",
              )
            }
          >
            <Pause aria-hidden="true" className="size-4" />
            Pause
          </Button>
        ) : source.status === "paused" ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy}
            onClick={() =>
              void act(
                () => resume.mutateAsync({ sourceId: source.id }),
                "Monitoring resumed.",
              )
            }
          >
            <Play aria-hidden="true" className="size-4" />
            Resume
          </Button>
        ) : null}
        {canWiden && source.backfillDays !== ALL_TIME_BACKFILL ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy}
            onClick={() =>
              void act(
                () =>
                  update.mutateAsync({
                    sourceId: source.id,
                    backfillDays: ALL_TIME_BACKFILL,
                  }),
                "Importing all history. It keeps going in the background until it is done.",
              )
            }
          >
            <History aria-hidden="true" className="size-4" />
            Import all history
          </Button>
        ) : null}
        {canWiden && source.backfillDays === ALL_TIME_BACKFILL ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy}
            onClick={() =>
              void act(
                () =>
                  update.mutateAsync({ sourceId: source.id, restart: true }),
                "Re-importing from the start. Items already indexed are skipped.",
              )
            }
          >
            <RotateCcw aria-hidden="true" className="size-4" />
            Re-import
          </Button>
        ) : null}
        {canWiden &&
        source.kind === "slack_channel_history" &&
        !source.exclusions.allConversations &&
        !source.shareWithCompany ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={busy}
            onClick={() =>
              void act(
                () =>
                  update.mutateAsync({
                    sourceId: source.id,
                    exclusions: {
                      ...source.exclusions,
                      allConversations: true,
                    },
                  }),
                "Reading every conversation, DMs included.",
              )
            }
          >
            <MessagesSquare aria-hidden="true" className="size-4" />
            Include all conversations
          </Button>
        ) : null}
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive min-h-9"
              disabled={busy}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              Remove
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {source.label}?</AlertDialogTitle>
              <AlertDialogDescription>
                Monitoring stops and every item indexed from this source is
                deleted from HydraDB. Your mail and events stay where they are.
                Items HydraDB is still indexing are removed as soon as it
                allows.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction
                onClick={() =>
                  void act(async () => {
                    const result = await remove.mutateAsync({
                      sourceId: source.id,
                    });
                    if (!result.removed)
                      throw new Error(
                        `${result.remaining} item(s) are still being removed; this finishes automatically.`,
                      );
                  }, "Source removed.")
                }
              >
                Remove and delete data
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  );
}
