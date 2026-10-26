"use client";

import { useState } from "react";
import { Inbox } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import {
  RADAR_WINDOW_LABELS,
  TRIAGE_BAND_LABELS,
} from "~/server/radar/config";
import { QueueListSkeleton } from "./queue-list.skeleton";
import { QueueRow } from "./queue-row";
import { radarQueueInput, type RadarParams } from "./radar-format";
import { useCompetitorName } from "./use-competitor-name";

export const QUEUE_PAGE = 50;

// The ranked queue (docs/radar-redesign-plan.md 5.5): one list, band first.
export function QueueList({
  params,
  update,
  selectedCompanyId,
  onSelectCompany,
}: {
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
  selectedCompanyId: string | null;
  onSelectCompany: (companyId: string) => void;
}) {
  const [shown, setShown] = useState(QUEUE_PAGE);
  const competitorName = useCompetitorName(params.competitorSlug);
  const { data, isLoading, error, refetch } = trpc.radar.getQueue.useQuery(
    radarQueueInput(params),
    { refetchOnMount: "always" },
  );

  if (isLoading) return <QueueListSkeleton />;

  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load the queue."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  const filtered =
    params.band !== null ||
    params.competitorSlug !== null ||
    params.categorySlug !== null;

  if (data.items.length === 0) {
    return filtered ? (
      <EmptyState
        icon={Inbox}
        title={`No ${
          params.band ? TRIAGE_BAND_LABELS[params.band].toLowerCase() : ""
        } accounts${competitorName ? ` for ${competitorName}` : ""}`.replace(
          "  ",
          " ",
        )}
        description="Clear the filters to see the whole window."
        action={
          <Button
            variant="outline"
            onClick={() =>
              update({ band: null, competitorSlug: null, categorySlug: null })
            }
          >
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={Inbox}
        title={`Nothing new in ${RADAR_WINDOW_LABELS[params.window].label}`}
        description="Widen the window or clear the filters."
        action={
          params.window !== "30d" && params.window !== "all" ? (
            <Button variant="outline" onClick={() => update({ window: "30d" })}>
              Show 30 days
            </Button>
          ) : undefined
        }
      />
    );
  }

  const visible = data.items.slice(0, shown);
  const remaining = data.items.length - visible.length;

  return (
    <Card className="gap-0 py-0">
      <CardContent className="px-0">
        <ul className="divide-border divide-y">
          {visible.map((row) => (
            <QueueRow
              key={row.company.id}
              row={row}
              selected={row.company.id === selectedCompanyId}
              onSelect={onSelectCompany}
            />
          ))}
        </ul>
        {remaining > 0 && (
          <div className="flex justify-center px-4 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShown((n) => n + QUEUE_PAGE)}
            >
              {`Show more (${remaining})`}
            </Button>
          </div>
        )}
        {data.truncated && remaining === 0 && (
          <p className="text-muted-foreground px-4 py-3 text-xs">
            Showing the first {data.items.length}. Narrow the window or pick a
            band to see the rest.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
