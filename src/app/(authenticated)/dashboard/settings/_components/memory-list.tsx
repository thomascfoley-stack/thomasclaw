"use client";

import { useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Brain, Search, SearchX } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { SearchInput } from "~/components/core/search-input";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { MemoryCard } from "./memory-card";
import { groupByDate } from "./memory-date-groups";
import { MemoryListSkeleton } from "./memory-list.skeleton";

const ALL_BUCKETS = "all";

// The stored memories, easy to scan: search by meaning, filter by bucket,
// newest first in timeline sections. HydraDB failures show, never hide.
export function MemoryList() {
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const [bucket, setBucket] = useState(ALL_BUCKETS);
  const searching = query.trim().length > 0;

  const { data: bucketData } = trpc.trustclaw.getBuckets.useQuery();
  const bucketLabels = useMemo(
    () => new Map((bucketData?.buckets ?? []).map((b) => [b.slug, b.label])),
    [bucketData],
  );

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.trustclaw.getMemories.useInfiniteQuery(
    {
      limit: 50,
      ...(searching ? { query: query.trim() } : {}),
      ...(bucket !== ALL_BUCKETS ? { bucket } : {}),
    },
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      placeholderData: keepPreviousData,
    },
  );

  const deleteMemory = trpc.trustclaw.deleteMemory.useMutation({
    onSuccess: () => {
      showSuccessToast("Memory deleted");
      void utils.trustclaw.getMemories.invalidate();
    },
    onError: trpcToastOnError,
  });

  const memories = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data],
  );
  const configured = data?.pages[0]?.configured ?? true;
  const total = data?.pages[0]?.total ?? null;
  const groups = useMemo(
    () =>
      searching
        ? [{ label: "", items: memories }]
        : groupByDate(memories, (m) => m.createdAt),
    [memories, searching],
  );

  if (isLoading) return <MemoryListSkeleton />;
  if (error) {
    return (
      <ErrorDisplay
        message={error.message || "Failed to load memories"}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }
  if (!configured) {
    return (
      <EmptyState
        icon={Brain}
        title="Memory is off"
        description="Memory isn't set up on this server yet. Ask whoever runs it to connect HydraDB."
      />
    );
  }

  const filtered = searching || bucket !== ALL_BUCKETS;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <SearchInput
            type="search"
            placeholder="Search memories by meaning…"
            aria-label="Search memories"
            className="pl-9"
            debounceMs={350}
            onSearch={setQuery}
          />
        </div>
        <Select value={bucket} onValueChange={setBucket}>
          <SelectTrigger
            className="w-full sm:w-44"
            aria-label="Filter by bucket"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_BUCKETS}>All buckets</SelectItem>
            {(bucketData?.buckets ?? []).map((b) => (
              <SelectItem key={b.slug} value={b.slug}>
                {b.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <p
        className="text-muted-foreground flex items-center gap-2 text-xs"
        aria-live="polite"
      >
        {searching
          ? `${memories.length} ${memories.length === 1 ? "match" : "matches"}, best first`
          : total !== null
            ? `${memories.length} of ${total} memories, newest first`
            : `${memories.length} ${memories.length === 1 ? "memory" : "memories"}${hasNextPage ? " so far" : ""}, newest first`}
        {isFetching && !isFetchingNextPage && <Spinner className="size-3" />}
      </p>

      {memories.length === 0 ? (
        <EmptyState
          icon={filtered ? SearchX : Brain}
          title={filtered ? "Nothing matches" : "No memories yet"}
          description={
            filtered
              ? "Try other words or another bucket."
              : "Your agent will remember things as you chat."
          }
        />
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.label || "results"} className="space-y-2">
              {group.label && (
                <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  {group.label}
                </h3>
              )}
              <ul className="space-y-2">
                {group.items.map((memory) => (
                  <MemoryCard
                    key={memory.id}
                    memory={memory}
                    bucketLabel={
                      bucketLabels.get(memory.category) ?? memory.category
                    }
                    query={query}
                    isDeleting={
                      deleteMemory.isPending &&
                      deleteMemory.variables?.id === memory.id
                    }
                    onDelete={async () => {
                      await deleteMemory.mutateAsync({ id: memory.id });
                    }}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {hasNextPage && (
        <div className="flex justify-center pt-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? (
              <>
                <Spinner className="mr-2" />
                Loading…
              </>
            ) : (
              "Load more"
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
