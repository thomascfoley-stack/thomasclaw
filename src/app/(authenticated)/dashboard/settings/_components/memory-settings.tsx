"use client";

import Link from "next/link";
import { ArrowRight, Brain, Network } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

export function MemorySettings() {
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getMemories.useInfiniteQuery(
      { limit: 50 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor },
    );
  const first = data?.pages[0];
  const configured = first?.configured ?? true;
  const total = first?.total ?? null;
  const loaded = first?.items.length ?? 0;
  const more = !!first?.nextCursor;

  const summary = !configured
    ? "Memory isn't set up on this server yet, so nothing is remembered between conversations."
    : total !== null
      ? `${total} ${total === 1 ? "memory" : "memories"} saved.`
      : loaded === 0
        ? "Nothing remembered yet. Your agent saves things as you chat."
        : `${loaded}${more ? "+" : ""} ${loaded === 1 && !more ? "memory" : "memories"} saved.`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Brain className="h-4 w-4" />
          Memory
        </CardTitle>
        <CardDescription>
          What your agent remembers across conversations. Search, read and
          delete memories, or explore how people, companies and topics connect.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <Skeleton className="h-5 w-48" />
        ) : error ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-destructive">
              Couldn&apos;t load your memory status.
            </span>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="text-foreground text-sm font-medium">{summary}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="h-11 w-full sm:h-9 sm:w-auto">
            <Link href="/dashboard/settings/memory?view=memories">
              Browse memories
              <ArrowRight className="size-4" />
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-11 w-full sm:h-9 sm:w-auto"
          >
            <Link href="/dashboard/settings/memory">
              <Network className="size-4" />
              Open memory graph
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
