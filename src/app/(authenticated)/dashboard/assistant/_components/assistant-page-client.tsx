"use client";

import Link from "next/link";
import { Database, FileText, ShieldCheck } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { AssistantThreadControls } from "./assistant-thread-controls";
import { DailyBriefSchedule } from "./daily-brief-schedule";
import { BriefResults } from "./brief-results";
import { BriefResultsSkeleton } from "./brief-results.skeleton";
import { InboxSortingCard } from "./inbox-sorting-card";
import { MeetingPrepCard } from "./meeting-prep-card";
import { MemoryCard } from "./memory-card";
import { WhatsAppLinkCard } from "./whatsapp-link-card";

// draftsEnabled / sendsEnabled come from the server page
// (ASSISTANT_DRAFTS_ENABLED / ASSISTANT_SENDS_ENABLED plus the brief gate);
// the procedures enforce the same flags, this only hides the UI.
export function AssistantPageClient({
  draftsEnabled = false,
  sendsEnabled = false,
}: {
  draftsEnabled?: boolean;
  sendsEnabled?: boolean;
}) {
  const { data, error, isFetching, refetch } = trpc.assistant.getBrief.useQuery(
    undefined,
    {
      enabled: false,
      retry: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      gcTime: 0,
    },
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Badge variant="secondary">Pilot</Badge>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Assistant
          </h1>
          <p className="text-muted-foreground text-sm">
            A source review, only when you ask.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/dashboard/assistant/sources">
              <Database aria-hidden="true" className="size-4" />
              Sources
            </Link>
          </Button>
          <Button
            className="min-h-11"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <FileText aria-hidden="true" className="size-4" />
            {isFetching ? "Generating brief…" : "Generate brief"}
          </Button>
        </div>
      </header>

      <Card>
        <CardContent className="flex gap-3 text-sm">
          <ShieldCheck
            aria-hidden="true"
            className="text-muted-foreground mt-0.5 size-5 shrink-0"
          />
          <div className="space-y-2">
            <p className="font-medium">Read-only brief, on demand.</p>
            <p className="text-muted-foreground">
              Reviews Gmail metadata and today’s primary calendar meetings.
              Inbox bodies are not read. A model sees the mail only if you turn
              on inbox sorting, and then only each message’s headers and Gmail’s
              short snippet. The brief itself creates no drafts, sends nothing,
              writes no memory and schedules nothing. Chat permissions are
              unchanged. Meeting prep, reply drafts and memory below are
              separate and act only when you ask.
            </p>
          </div>
        </CardContent>
      </Card>

      <AssistantThreadControls />

      <WhatsAppLinkCard />

      <DailyBriefSchedule />

      <InboxSortingCard />

      {isFetching ? (
        <BriefResultsSkeleton />
      ) : error ? (
        <ErrorDisplay
          message="The brief could not be generated. Try again when you’re ready."
          retryText="Retry brief"
          onRetry={() => void refetch()}
        />
      ) : data ? (
        <BriefResults
          data={data}
          draftsEnabled={draftsEnabled}
          sendsEnabled={sendsEnabled}
        />
      ) : (
        <Card>
          <CardContent className="space-y-2 py-6 text-center">
            <h2 className="font-medium">Your sources haven’t been reviewed</h2>
            <p className="text-muted-foreground text-sm">
              Generate a brief to review today’s meetings and a bounded inbox
              sample. Nothing is fetched automatically on page load or focus.
            </p>
          </CardContent>
        </Card>
      )}

      <MeetingPrepCard />
      <MemoryCard />
    </div>
  );
}
