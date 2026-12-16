"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import { useHydrated } from "~/components/core/use-hydrated";
import { LabAsk } from "./lab-ask";
import { LabDetailSheet } from "./lab-detail-sheet";
import { percent } from "./lab-format";
import { LabLog } from "./lab-log";
import { LabResult } from "./lab-result";
import { LabSummary } from "./lab-summary";
import { LabSummarySkeleton } from "./lab-summary.skeleton";

type Run = RouterOutputs["lab"]["run"];

// The Lab: every question here is answered twice over the same HydraDB data,
// once with the graph and once by vector search alone, and the differences
// are kept so anyone can check them.
export function LabRoom() {
  const hydrated = useHydrated();
  const {
    data,
    isLoading: loadingSummary,
    error,
    refetch,
  } = trpc.lab.getSummary.useQuery();
  const summary = hydrated ? data : undefined;
  const isLoading = loadingSummary || !hydrated;
  const [latest, setLatest] = useState<Run | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-12 px-4 py-8 md:px-8 md:py-12">
        <header className="space-y-2">
          <h1 className="font-heading text-foreground text-2xl font-semibold tracking-tight md:text-3xl">
            Lab
          </h1>
          <p className="text-muted-foreground max-w-2xl text-sm md:text-base">
            The same question, asked two ways over the same data: HydraDB&apos;s
            graph retrieval, and vector search alone. Every result is kept, so
            you can check the difference yourself.
          </p>
        </header>

        {error && (
          <ErrorDisplay
            message="Failed to load the Lab"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        )}

        {summary && !summary.configured && (
          <EmptyState
            icon={FlaskConical}
            title="The Lab is off"
            description="It compares two ways of searching memory, and memory isn't set up on this server yet."
          />
        )}

        {summary?.configured && (
          <section aria-label="Ask" className="space-y-6">
            <LabAsk
              canUseCompany={summary.canUseCompany}
              onResult={setLatest}
            />
            {latest && (
              <div className="border-border space-y-5 rounded-lg border p-4 md:p-5">
                <p className="text-foreground text-sm font-medium">
                  {latest.query}
                </p>
                <ErrorBoundary>
                  <LabResult graph={latest.graph} vector={latest.vector} />
                </ErrorBoundary>
              </div>
            )}
          </section>
        )}

        {isLoading && <LabSummarySkeleton />}
        {summary && summary.total > 0 && <LabSummary summary={summary} />}

        {summary?.configured && (
          <>
            <LabLog onOpen={setOpenId} />
            <p className="text-muted-foreground text-xs">
              {summary.sampleRate > 0
                ? `About ${percent(summary.sampleRate, 1)}% of chat recalls are run again here in the background, both ways. Vector only means HydraDB's own similarity search with the graph switched off.`
                : "Background sampling of chat recalls is off. Vector only means HydraDB's own similarity search with the graph switched off."}
            </p>
          </>
        )}
      </div>
      <LabDetailSheet id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
