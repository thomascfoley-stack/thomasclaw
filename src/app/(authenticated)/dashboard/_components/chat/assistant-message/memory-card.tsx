"use client";

import { useState } from "react";
import { Brain, Trash2, Undo2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import type { MemoryCardData } from "../../tool-results/memory/schema";

interface MemoryCardProps {
  data: MemoryCardData;
  onOpenDetails: () => void;
}

export function MemoryCard({ data, onOpenDetails }: MemoryCardProps) {
  const utils = trpc.useUtils();
  const [remembered, setRemembered] = useState(data.action === "saved");
  const [id, setId] = useState(data.action === "saved" ? data.id : null);

  const refresh = () => void utils.trustclaw.getMemories.invalidate();
  const forget = trpc.trustclaw.deleteMemory.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      setRemembered(false);
      setId(null);
      refresh();
    },
  });
  const save = trpc.trustclaw.saveMemory.useMutation({
    onError: trpcToastOnError,
    onSuccess: (stored) => {
      setRemembered(true);
      setId(stored.id);
      refresh();
    },
  });

  return (
    <div className="border-border bg-card w-full max-w-xl overflow-hidden rounded-xl border">
      <div className="border-border flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Brain className="text-primary size-4 shrink-0" />
          <span className="truncate text-sm font-medium">
            {remembered ? "Saved to memory" : "Forgotten"}
          </span>
          <Badge variant="secondary" className="shrink-0">
            {data.bucket}
          </Badge>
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
          className={cn(
            "text-sm break-words whitespace-pre-wrap",
            !remembered && "text-muted-foreground line-through",
          )}
        >
          {data.content}
        </p>
        {remembered && id && (
          <Button
            variant="ghost"
            size="sm"
            disabled={forget.isPending}
            className="text-muted-foreground hover:text-destructive -ml-2"
            onClick={() => void forget.mutateAsync({ id })}
          >
            {forget.isPending ? <Spinner /> : <Trash2 className="size-3.5" />}
            Forget
          </Button>
        )}
        {!remembered && (
          <Button
            variant="outline"
            size="sm"
            disabled={save.isPending}
            onClick={() =>
              void save.mutateAsync({
                content: data.content,
                bucket: data.bucket,
              })
            }
          >
            {save.isPending ? <Spinner /> : <Undo2 className="size-3.5" />}
            Undo
          </Button>
        )}
      </div>
    </div>
  );
}
