"use client";

import { Brain, Ghost } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { useChatAgent } from "./use-chat-agent";

interface MemoryBucketControlProps {
  // Borderless, small: for the row under the composer.
  compact?: boolean;
  // Set: this chat's own bucket. Unset: the default for new chats.
  conversationId?: string;
}

export function MemoryBucketControl({
  compact = false,
  conversationId,
}: MemoryBucketControlProps) {
  const chat = useChatAgent(conversationId);
  const utils = trpc.useUtils();
  const { data } = trpc.trustclaw.getInstance.useQuery();
  const { data: bucketData } = trpc.trustclaw.getBuckets.useQuery();
  const instance = data?.instance;
  const buckets = bucketData?.buckets ?? [];

  const updateSettings = trpc.trustclaw.updateSettings.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getInstance.invalidate(),
  });

  if (!instance) {
    return null;
  }

  const incognito = instance.incognitoMode;
  const bucket =
    (conversationId ? chat.memoryBucket : null) ?? instance.activeMemoryBucket;

  return (
    <div className="flex items-center gap-1">
      <Select
        value={bucket}
        disabled={incognito || updateSettings.isPending}
        onValueChange={(value) =>
          void (conversationId
            ? chat.setBucket(value)
            : updateSettings.mutateAsync({ activeMemoryBucket: value }))
        }
      >
        <SelectTrigger
          size={compact ? "sm" : "default"}
          className={
            compact
              ? "text-muted-foreground hover:text-foreground hover:bg-accent w-auto max-w-[9rem] gap-1 rounded-lg border-0 bg-transparent px-2 text-xs font-medium shadow-none data-[size=sm]:h-7 dark:bg-transparent"
              : "h-9 w-[120px] sm:w-[150px]"
          }
          aria-label="Active memory bucket"
        >
          {compact && <Brain className="size-3.5 shrink-0" />}
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {buckets.map((option) => (
            <SelectItem key={option.slug} value={option.slug}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Tooltip>
        <TooltipTrigger asChild>
          {/* A faint icon tint is far too easy to miss for a mode that
              silently disables all memory - when on, show an explicit
              labeled pill instead of a bare icon. */}
          <Button
            variant="ghost"
            size={incognito ? "sm" : "icon"}
            className={
              incognito
                ? compact
                  ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive h-7 gap-1.5 rounded-lg border px-2"
                  : "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive h-9 gap-1.5 border px-2.5"
                : compact
                  ? "text-muted-foreground hover:text-foreground size-7 rounded-lg"
                  : "h-9 w-9"
            }
            onClick={() =>
              void updateSettings.mutateAsync({ incognitoMode: !incognito })
            }
            disabled={updateSettings.isPending}
            aria-label="Incognito"
            aria-pressed={incognito}
          >
            <Ghost className={compact ? "size-3.5" : "h-4 w-4"} />
            {incognito && (
              <span className="text-xs font-medium">Incognito</span>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {incognito
            ? "Incognito is on: nothing is recalled from memory or saved to it. Click to turn it off."
            : "Go incognito: nothing is recalled from memory or saved to it"}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
