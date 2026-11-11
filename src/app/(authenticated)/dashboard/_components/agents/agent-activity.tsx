"use client";

import { CircleCheck, CircleX, MessageSquareText } from "lucide-react";
import dayjs from "~/lib/dayjs";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { AgentActivitySkeleton } from "./agent-activity.skeleton";

type ActivityItem =
  RouterOutputs["trustclaw"]["getAgentActivity"]["items"][number];

const OUTCOME_LABELS: Record<ActivityItem["outcome"], string> = {
  running: "Running",
  quiet: "Quiet",
  reported: "Found something",
  done: "Done",
  failed: "Failed",
};

function formatTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens} tokens`;
  return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k tokens`;
}

function OutcomeIcon({ outcome }: { outcome: ActivityItem["outcome"] }) {
  if (outcome === "running") {
    return <Spinner className="text-primary mt-0.5 size-4 shrink-0" />;
  }
  if (outcome === "failed") {
    return <CircleX className="text-destructive mt-0.5 size-4 shrink-0" />;
  }
  if (outcome === "reported") {
    return (
      <MessageSquareText className="text-chart-4 mt-0.5 size-4 shrink-0" />
    );
  }
  return (
    <CircleCheck
      className={cn(
        "mt-0.5 size-4 shrink-0",
        outcome === "quiet" ? "text-muted-foreground" : "text-chart-2",
      )}
    />
  );
}

interface AgentActivityProps {
  conversationId: string;
}

// The agent's recent heartbeat checks and task runs: when, which job, how
// it went, a short result or error, and tokens.
export function AgentActivity({ conversationId }: AgentActivityProps) {
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.trustclaw.getAgentActivity.useInfiniteQuery(
    { conversationId, limit: 15 },
    {
      getNextPageParam: (last) => last.nextCursor,
      // A run started from Check now ends on the server.
      refetchInterval: 30_000,
    },
  );

  if (error) {
    return (
      <div className="text-sm">
        <p className="text-muted-foreground">Couldn&apos;t load its activity.</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="text-primary mt-1 hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }
  if (isLoading || !data) return <AgentActivitySkeleton />;

  const items = data.pages.flatMap((page) => page.items);
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Nothing yet. Its heartbeat checks and scheduled tasks show up here.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <ul className="divide-border divide-y">
        {items.map((item) => (
          <li key={item.id} className="flex gap-2.5 py-2.5">
            <OutcomeIcon outcome={item.outcome} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-sm font-medium">{item.job}</p>
                <span
                  className="text-muted-foreground shrink-0 text-xs"
                  title={dayjs(item.startedAt).format("MMM D, YYYY h:mm A")}
                >
                  {dayjs(item.startedAt).fromNow()}
                </span>
              </div>
              {item.summary && (
                <p
                  className={cn(
                    "line-clamp-3 text-xs break-words",
                    item.outcome === "failed"
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {item.summary}
                </p>
              )}
              <p className="text-muted-foreground text-[11px]">
                {[
                  OUTCOME_LABELS[item.outcome],
                  item.trigger === "retry" ? "automatic retry" : null,
                  item.trigger === "manual" ? "run by you" : null,
                  item.tokens > 0 ? formatTokens(item.tokens) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          className="w-full"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage && <Spinner />}
          Show older runs
        </Button>
      )}
    </div>
  );
}
