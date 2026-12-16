"use client";

import {
  Download,
  FileText,
  Globe,
  Plug,
  RefreshCw,
  Trash2,
} from "lucide-react";
import dayjs from "~/lib/dayjs";
import { formatBytes } from "~/lib/format-bytes";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  showSuccessToast,
  showTrpcErrorToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";

type KnowledgeSource =
  RouterOutputs["trustclaw"]["getKnowledgeSources"]["sources"][number];

const KIND_ICON = { file: FileText, url: Globe, app: Plug } as const;

function originLabel(source: KnowledgeSource): string | null {
  if (source.kind === "file" && source.sizeBytes !== null) {
    return formatBytes(source.sizeBytes);
  }
  if (source.url) {
    try {
      return new URL(source.url).hostname;
    } catch {
      return null;
    }
  }
  return source.appType;
}

function StatusBadge({ status }: { status: string }) {
  if (status === "completed") return <Badge variant="secondary">Ready</Badge>;
  if (status === "failed") return <Badge variant="destructive">Failed</Badge>;
  return (
    <Badge variant="outline" className="gap-1">
      <Spinner className="size-3" />
      Indexing
    </Badge>
  );
}

export function KnowledgeSourceRow({
  source,
  bucketLabel,
  canDownload,
}: {
  source: KnowledgeSource;
  bucketLabel: string;
  canDownload: boolean;
}) {
  const utils = trpc.useUtils();
  const invalidate = () => {
    void utils.trustclaw.getKnowledgeSources.invalidate();
    void utils.trustclaw.getHydraGraph.invalidate();
    void utils.trustclaw.getMemoryUsage.invalidate();
  };

  const remove = trpc.trustclaw.deleteKnowledgeSource.useMutation({
    onError: trpcToastOnError,
    onSuccess: invalidate,
  });
  const resync = trpc.trustclaw.resyncKnowledgeSource.useMutation({
    onSuccess: invalidate,
  });
  const setSync = trpc.trustclaw.setKnowledgeSourceSync.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getKnowledgeSources.invalidate(),
  });
  const download = trpc.trustclaw.getKnowledgeDownloadUrl.useMutation();

  const Icon = KIND_ICON[source.kind as keyof typeof KIND_ICON] ?? FileText;
  const origin = originLabel(source);

  const onResync = async () => {
    try {
      await resync.mutateAsync({ id: source.id });
      showSuccessToast("Re-synced");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const onDownload = async () => {
    // Open the tab synchronously, inside the click: Safari/iOS block a
    // window.open that only happens after an await. Point it at the
    // time-limited link once it arrives.
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    try {
      const { url } = await download.mutateAsync({ id: source.id });
      if (popup) {
        popup.location.href = url;
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.click();
      }
    } catch (error) {
      popup?.close();
      showTrpcErrorToast(error);
    }
  };

  const onToggleSync = async (syncDaily: boolean) => {
    try {
      await setSync.mutateAsync({ id: source.id, syncDaily });
    } catch {
      // trpcToastOnError on the mutation already told the user.
    }
  };

  return (
    <li className="border-border bg-card flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md">
          <Icon className="text-muted-foreground size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          {source.url ? (
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground block truncate text-sm font-medium hover:underline"
            >
              {source.title}
            </a>
          ) : (
            <p className="text-foreground truncate text-sm font-medium">
              {source.title}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={source.status} />
            <Badge variant="outline">{bucketLabel}</Badge>
            {origin && (
              <span className="text-muted-foreground text-xs">{origin}</span>
            )}
            {source.lastSyncedAt && (
              <span className="text-muted-foreground text-xs">
                · {dayjs(source.lastSyncedAt).fromNow()}
              </span>
            )}
          </div>
          {source.error && (
            <p
              className={cn(
                "text-xs break-words",
                source.status === "failed"
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {source.error}
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
        {source.kind === "url" && (
          <>
            <label className="text-muted-foreground mr-1 flex items-center gap-1.5 text-xs">
              <Switch
                checked={source.syncDaily}
                disabled={setSync.isPending}
                onCheckedChange={(checked) => void onToggleSync(checked)}
                aria-label="Re-fetch daily"
              />
              Daily
            </label>
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              onClick={() => void onResync()}
              disabled={resync.isPending}
              aria-label="Re-sync now"
            >
              {resync.isPending ? (
                <Spinner />
              ) : (
                <RefreshCw className="size-4" />
              )}
            </Button>
          </>
        )}
        {source.kind === "file" && canDownload && (
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            onClick={() => void onDownload()}
            disabled={download.isPending}
            aria-label="Download original"
          >
            {download.isPending ? <Spinner /> : <Download className="size-4" />}
          </Button>
        )}
        <AlertDialog
          title="Remove this source?"
          description={`"${source.title}" will be removed from your knowledge base. This can't be undone.`}
          confirmLabel="Remove"
          confirmVariant="destructive"
          onConfirm={async () => {
            await remove.mutateAsync({ id: source.id });
          }}
          isPending={remove.isPending}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-9"
              disabled={remove.isPending}
              aria-label="Remove source"
            >
              <Trash2 className="size-4" />
            </Button>
          }
        />
      </div>
    </li>
  );
}
