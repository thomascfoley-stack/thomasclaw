"use client";

import { useState } from "react";
import Link from "next/link";
import { Brain, Trash2, Undo2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import type { MemoryCardData } from "../../tool-results/memory/schema";

interface MemoryCardProps {
  // One memory, or the same text saved to several buckets in a row.
  items: MemoryCardData[];
  onOpenDetails: () => void;
}

export function MemoryCard({ items, onOpenDetails }: MemoryCardProps) {
  const utils = trpc.useUtils();
  const first = items[0];
  const [remembered, setRemembered] = useState(first?.action === "saved");
  const [ids, setIds] = useState<string[]>(() =>
    first?.action === "saved"
      ? items.flatMap((item) => (item.id ? [item.id] : []))
      : [],
  );
  const [pending, setPending] = useState(false);
  const known = trpc.trustclaw.getBuckets.useQuery(undefined, {
    staleTime: 60_000,
  });
  const forget = trpc.trustclaw.deleteMemory.useMutation();
  const save = trpc.trustclaw.saveMemory.useMutation();

  if (!first) return null;
  const buckets = [...new Set(items.map((item) => item.bucket))];

  const run = async (work: () => Promise<void>) => {
    setPending(true);
    try {
      await work();
    } catch (error) {
      showTrpcErrorToast(error);
    } finally {
      setPending(false);
      void utils.trustclaw.getMemories.invalidate();
    }
  };

  const handleForget = () =>
    run(async () => {
      const gone = await Promise.all(
        ids.map((id) => forget.mutateAsync({ id })),
      );
      setIds([]);
      // Without one under that id, the link to all of them takes the button's place.
      if (gone.some(({ deleted }) => deleted)) setRemembered(false);
    });

  const handleUndo = () =>
    run(async () => {
      // Under the ids they had: the chat knows no others when it is opened again.
      const stored = await Promise.all(
        items.map(({ id, bucket }) =>
          save.mutateAsync({
            content: first.content,
            bucket,
            ...(id ? { id } : {}),
          }),
        ),
      );
      setIds(stored.map((memory) => memory.id));
      setRemembered(true);
    });

  return (
    <div className="border-border bg-card w-full max-w-xl overflow-hidden rounded-xl border">
      <div className="border-border flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Brain className="text-primary size-4 shrink-0" />
          <span className="text-sm font-medium">
            {remembered ? "Saved to memory" : "Forgotten"}
          </span>
          {!known.isLoading &&
            buckets.map((slug) => (
              <Badge key={slug} variant="secondary">
                {known.data?.buckets.find((b) => b.slug === slug)?.label ??
                  slug}
              </Badge>
            ))}
        </div>
        <button
          type="button"
          onClick={onOpenDetails}
          className="text-muted-foreground hover:text-foreground shrink-0 text-xs transition-colors"
        >
          Details
        </button>
      </div>
      <div className="space-y-2 px-3 py-3">
        <p
          dir="auto"
          className={cn(
            "text-sm break-words whitespace-pre-wrap",
            !remembered && "text-muted-foreground line-through",
          )}
        >
          {first.content}
        </p>
        {remembered && ids.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            className="text-muted-foreground hover:text-destructive -ml-2"
            onClick={() => void handleForget()}
          >
            {pending ? <Spinner /> : <Trash2 className="size-3.5" />}
            Forget
          </Button>
        )}
        {remembered && ids.length === 0 && (
          <Link
            href="/dashboard/graph?view=memories"
            className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
          >
            Manage in memory
          </Link>
        )}
        {!remembered && (
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => void handleUndo()}
          >
            {pending ? <Spinner /> : <Undo2 className="size-3.5" />}
            Undo
          </Button>
        )}
      </div>
    </div>
  );
}
