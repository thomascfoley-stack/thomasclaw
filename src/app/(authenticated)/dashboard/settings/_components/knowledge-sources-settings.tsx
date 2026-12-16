"use client";

import { useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Library, MessageSquareText } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Spinner } from "~/components/ui/spinner";
import { KNOWLEDGE_PAGE } from "~/server/api/routers/trustclaw/getKnowledgeSources.schema";
import { KnowledgeSourcesSettingsSkeleton } from "./knowledge-sources-settings.skeleton";
import { KnowledgeUploadZone } from "./knowledge-upload-zone";
import { KnowledgeUrlForm } from "./knowledge-url-form";
import { KnowledgeSourceRow } from "./knowledge-source-row";

const DEFAULT_BUCKET = "general";
const POLL_MS = 5000;

export function KnowledgeSourcesSettings() {
  const [bucket, setBucket] = useState(DEFAULT_BUCKET);
  const [limit, setLimit] = useState(KNOWLEDGE_PAGE);

  const buckets = trpc.trustclaw.getBuckets.useQuery();
  const { data, isLoading, isPlaceholderData, error, refetch } =
    // At first the same question as the page and the overview ask.
    trpc.trustclaw.getKnowledgeSources.useQuery(
      limit === KNOWLEDGE_PAGE ? undefined : { limit },
      {
        refetchOnMount: "always",
        placeholderData: keepPreviousData,
        // Keep polling while HydraDB is still indexing something; stop once
        // everything has settled.
        refetchInterval: (query) =>
          query.state.data?.sources.some(
            (s) => s.status === "queued" || s.status === "processing",
          )
            ? POLL_MS
            : false,
      },
    );

  // A bucket deleted elsewhere (or by another tab) must not stay selected -
  // the next upload would fail against a slug that no longer exists.
  const activeBucket = buckets.data?.buckets.some((b) => b.slug === bucket)
    ? bucket
    : DEFAULT_BUCKET;

  const labelFor = (slug: string) =>
    buckets.data?.buckets.find((b) => b.slug === slug)?.label ?? slug;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Library className="h-4 w-4" />
          Knowledge sources
        </CardTitle>
        <CardDescription>
          Files and links your agent can search. Pick a bucket, then upload a
          file or paste a link.
          {data?.keepsOriginals === false &&
            " The text is kept, not the file itself."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <ErrorDisplay
            message="Failed to load knowledge sources"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : isLoading || !data ? (
          <KnowledgeSourcesSettingsSkeleton />
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-foreground text-sm font-medium">
                Add to bucket
              </p>
              <Select value={activeBucket} onValueChange={setBucket}>
                <SelectTrigger className="h-11 w-full sm:h-9 sm:w-64">
                  <SelectValue placeholder="Choose a bucket" />
                </SelectTrigger>
                <SelectContent>
                  {(
                    buckets.data?.buckets ?? [
                      { slug: DEFAULT_BUCKET, label: "General" },
                    ]
                  ).map((b) => (
                    <SelectItem key={b.slug} value={b.slug}>
                      {b.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <KnowledgeUploadZone bucket={activeBucket} />
            <KnowledgeUrlForm bucket={activeBucket} />

            <div className="border-border bg-muted/20 flex items-start gap-2 rounded-md border p-3">
              <MessageSquareText
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <p className="text-muted-foreground text-xs">
                <span className="text-foreground font-medium">
                  Connected apps:
                </span>{" "}
                ask your agent in chat, for example &ldquo;Add my Notion Q4
                roadmap page to Product knowledge.&rdquo; Say &ldquo;every
                morning&rdquo; to keep it in sync.
              </p>
            </div>

            {data.sources.length === 0 ? (
              <EmptyState
                icon={Library}
                title="No knowledge yet"
                description="Upload a file, add a link, or ask your agent to add something from a connected app."
              />
            ) : (
              <ul className="space-y-2">
                {data.sources.map((source) => (
                  <KnowledgeSourceRow
                    key={source.id}
                    source={source}
                    bucketLabel={labelFor(source.bucketSlug)}
                    canDownload={data.keepsOriginals}
                  />
                ))}
              </ul>
            )}
            {data.sources.length < data.total && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setLimit(limit + KNOWLEDGE_PAGE)}
                  disabled={isPlaceholderData}
                >
                  {isPlaceholderData ? (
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
          </>
        )}
      </CardContent>
    </Card>
  );
}
