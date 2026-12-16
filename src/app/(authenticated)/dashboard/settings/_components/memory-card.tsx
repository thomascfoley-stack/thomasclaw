"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { ShareToCompanyButton } from "~/components/core/share-to-company-button";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import dayjs from "~/lib/dayjs";
import { highlightTerms } from "./highlight-terms";

type Memory = RouterOutputs["trustclaw"]["getMemories"]["items"][number];

const CLAMP_CHARS = 280;

export function MemoryCard({
  memory,
  bucketLabel,
  query,
  onDelete,
  isDeleting,
}: {
  memory: Memory;
  bucketLabel: string;
  query: string;
  onDelete: () => Promise<void>;
  isDeleting: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const long = memory.content.length > CLAMP_CHARS;
  const preview =
    memory.content.length > 120
      ? `${memory.content.slice(0, 120)}…`
      : memory.content;

  return (
    <li className="group border-border bg-card hover:border-primary/30 rounded-lg border p-3 transition-colors sm:p-4">
      <p
        dir="auto"
        className={`text-foreground text-start text-sm leading-relaxed break-words whitespace-pre-line ${
          long && !expanded ? "line-clamp-4" : ""
        }`}
      >
        {highlightTerms(memory.content, query)}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant="secondary">{bucketLabel}</Badge>
        {memory.createdAt && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground text-xs">
                {dayjs(memory.createdAt).fromNow()}
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {dayjs(memory.createdAt).format("MMM D, YYYY h:mm A")}
            </TooltipContent>
          </Tooltip>
        )}
        {long && (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Show less" : "Show more"}
          </Button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <ShareToCompanyButton
            input={{
              from: "memory",
              memoryId: memory.id,
              text: memory.content,
            }}
            preview={memory.content}
          />
          <AlertDialog
            title="Delete this memory?"
            description={`"${preview}" will be permanently forgotten. This can't be undone.`}
            confirmLabel="Delete"
            onConfirm={onDelete}
            isPending={isDeleting}
            trigger={
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive size-11 sm:size-8"
                disabled={isDeleting}
                aria-label="Delete memory"
              >
                <Trash2 className="size-4" />
              </Button>
            }
          />
        </div>
      </div>
    </li>
  );
}
