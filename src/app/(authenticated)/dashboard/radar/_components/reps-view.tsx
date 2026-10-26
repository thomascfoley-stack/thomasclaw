"use client";

import { useState } from "react";
import { UsersRound } from "lucide-react";
import { trpc } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  REP_STATUS_LABELS,
  TRACKED_ROLE_LABELS,
} from "~/server/radar/config";
import { REP_STATUSES, type RepStatus } from "~/server/radar/types";
import { RADAR_REPS_DEFAULT_INPUT } from "./radar-format";
import { RepsViewSkeleton } from "./reps-view.skeleton";
import { CompetitorRepsTable } from "./competitor-reps-table";
import { AddRepDialog } from "./add-rep-dialog";
import { RefreshRosterButton } from "./refresh-roster-button";
import { RepEventsCard } from "./rep-events-card";
import { RosterTruncationBanner } from "./roster-truncation-banner";

type StatusFilter = RepStatus | "all";
const STATUS_FILTERS: readonly StatusFilter[] = [...REP_STATUSES, "all"];
const ALL_COMPETITORS = "all";

function parseStatusFilter(v: string): StatusFilter {
  return STATUS_FILTERS.find((s) => s === v) ?? "active";
}

export function RepsView() {
  const [status, setStatus] = useState<StatusFilter>(
    RADAR_REPS_DEFAULT_INPUT.status,
  );
  const [competitorSlug, setCompetitorSlug] = useState<string>(ALL_COMPETITORS);
  const [categorySlug, setCategorySlug] = useState<string>(ALL_COMPETITORS);

  const { data, isLoading, error, refetch } = trpc.radar.getReps.useQuery({
    status,
    ...(competitorSlug !== ALL_COMPETITORS ? { competitorSlug } : {}),
    ...(categorySlug !== ALL_COMPETITORS ? { categorySlug } : {}),
  });
  const competitorsQuery = trpc.radar.getCompetitors.useQuery();
  const competitorOptions = competitorsQuery.data?.competitors ?? [];
  const categoriesQuery = trpc.radar.getCategories.useQuery();
  const categoryOptions = categoriesQuery.data?.categories ?? [];

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <Tabs
            value={status}
            onValueChange={(v) => setStatus(parseStatusFilter(v))}
          >
            <TabsList>
              {STATUS_FILTERS.map((s) => (
                <TabsTrigger key={s} value={s} className="px-3">
                  {s === "all" ? "All" : REP_STATUS_LABELS[s]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {categoryOptions.length > 0 && (
            <Select value={categorySlug} onValueChange={setCategorySlug}>
              <SelectTrigger
                className="w-full sm:w-44"
                aria-label="Filter by category"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_COMPETITORS}>All categories</SelectItem>
                {categoryOptions.map((c) => (
                  <SelectItem key={c.id} value={c.slug}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={competitorSlug} onValueChange={setCompetitorSlug}>
            <SelectTrigger
              className="w-full sm:w-48"
              aria-label="Filter by competitor"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_COMPETITORS}>All competitors</SelectItem>
              {competitorOptions.map((c) => (
                <SelectItem key={c.slug} value={c.slug}>
                  {c.active ? c.name : `${c.name} (paused)`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <AddRepDialog
            competitors={competitorOptions.filter((c) => c.active)}
            defaultCompetitorSlug={
              competitorSlug !== ALL_COMPETITORS ? competitorSlug : undefined
            }
          />
          <RefreshRosterButton />
        </div>
      </div>

      {isLoading ? (
        <RepsViewSkeleton />
      ) : error || !data ? (
        <ErrorDisplay
          message={error?.message ?? "Couldn't load reps."}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      ) : (
        <>
          {data.lastRoster && (
            <RosterTruncationBanner lastRoster={data.lastRoster} />
          )}
          <div className="text-muted-foreground space-y-1 text-xs">
            <p>
              {`Scanned roles: ${
                data.monitoredRoles
                  .map((r) => TRACKED_ROLE_LABELS[r])
                  .join(", ") || "none"
              }. Pinned reps are always scanned.`}
            </p>
            <p>
              {data.lastRoster
                ? `Last roster refresh ${
                    data.lastRoster.completedAt
                      ? dayjs(data.lastRoster.completedAt).fromNow()
                      : `(${data.lastRoster.status})`
                  }: ${data.lastRoster.repsJoined} joined, ${data.lastRoster.repsDeparted} departed, ${data.lastRoster.repsOutOfScope} out of scope.`
                : "The roster has not been refreshed yet."}
            </p>
          </div>

          {data.competitors.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title="No reps yet"
              description="Refresh the roster to find sales-facing people at each competitor, add a rep by LinkedIn URL, or add competitors in Settings."
            />
          ) : (
            <div className="space-y-4">
              {data.competitors.map((c) => (
                <CompetitorRepsTable
                  key={c.id}
                  competitor={c}
                  statusFilter={status}
                />
              ))}
            </div>
          )}
        </>
      )}

      <ErrorBoundary>
        <RepEventsCard />
      </ErrorBoundary>
    </div>
  );
}
