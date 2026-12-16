"use client";

import { useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { trpc } from "~/clients/trpc";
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
import { SEARCH_RESULTS } from "~/server/api/routers/trustclaw/getMemories.schema";
import { MemoryCard } from "./memory-card";
import { groupByDate } from "./memory-date-groups";
import { MemoryListEmpty } from "./memory-list-empty";
import { MemoryListSkeleton } from "./memory-list.skeleton";

const ALL_BUCKETS = "all";

// The stored memories, easy to scan: search, filter by bucket, newest first in
// timeline sections. Failures show, never hide.
export function MemoryList() {
  const utils = trpc.useUtils();
  // What is in the search box, and what is searched once the typing stops.
  const [typed, setTyped] = useState("");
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
    isPlaceholderData,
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
      void utils.trustclaw.getMemoryUsage.invalidate();
    },
    onError: trpcToastOnError,
  });

  const memories = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data],
  );
  const total = data?.pages[0]?.total ?? null;
  const groups = useMemo(
    () =>
      searching
        ? [{ label: "", items: memories }]
        : groupByDate(memories, (m) => m.createdAt),
    [memories, searching],
  );

  const count = memories.length;
  let status = `${count} ${count === 1 ? "memory" : "memories"}${hasNextPage ? " so far" : ""}, newest first`;
  if (isPlaceholderData) status = "Searching…";
  else if (count === 0) status = searching ? "No matches" : "No memories";
  else if (searching && count >= SEARCH_RESULTS) {
    status = `The ${SEARCH_RESULTS} best matches. Add a word to be more exact.`;
  } else if (searching) {
    status = `${count} ${count === 1 ? "match" : "matches"}, best first`;
  } else if (total !== null) {
    status = `${count} of ${total.toLocaleString()} memories, newest first`;
  }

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
            placeholder="Search memories…"
            aria-label="Search memories"
            className="pl-9"
            debounceMs={350}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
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
        {status}
        {isFetching && !isFetchingNextPage && <Spinner className="size-3" />}
      </p>

      {memories.length === 0 && !isPlaceholderData && (
        <MemoryListEmpty
          query={query.trim()}
          bucketLabel={
            bucket === ALL_BUCKETS ? null : (bucketLabels.get(bucket) ?? bucket)
          }
          onClearSearch={() => {
            setTyped("");
            setQuery("");
          }}
          onAllBuckets={() => setBucket(ALL_BUCKETS)}
        />
      )}
      {memories.length > 0 && (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.label || "results"} className="space-y-2">
              {group.label && (
                <h3 className="text-muted-foreground text-xs font-medium">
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
