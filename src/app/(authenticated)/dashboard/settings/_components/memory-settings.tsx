"use client";

import Link from "next/link";
import { ArrowRight, Network } from "lucide-react";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { MemoryList } from "./memory-list";

export function MemorySettings() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Memory</CardTitle>
        <CardDescription>
          Things your agent has remembered across conversations. Delete any you
          don&apos;t want it to keep.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="border-border bg-muted/30 flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center">
          <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg">
            <Network className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-foreground text-sm font-medium">
              Explore the memory graph
            </p>
            <p className="text-muted-foreground text-sm">
              The people, companies and topics HydraDB pulled from your mail,
              Slack, meetings, chats and memories, and how they connect.
            </p>
          </div>
          <Button asChild className="w-full sm:w-auto">
            <Link href="/dashboard/settings/memory">
              Open explorer
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>

        <ErrorBoundary
          fallback={
            <p className="text-muted-foreground text-sm">
              The memory list couldn&apos;t be shown.
            </p>
          }
        >
          <MemoryList />
        </ErrorBoundary>
      </CardContent>
    </Card>
  );
}
