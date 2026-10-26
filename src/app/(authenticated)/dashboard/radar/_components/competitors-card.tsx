"use client";

import { Building2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Badge } from "~/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { AddCompetitorDialog } from "./add-competitor-dialog";
import { CategoryChip } from "./category-chip";
import { ManageCategoriesDialog } from "./manage-categories-dialog";
import { CompetitorActionsMenu } from "./competitor-actions-menu";
import { CompetitorsCardSkeleton } from "./competitors-card.skeleton";
import { safeLinkedInHref } from "./radar-format";

// Settings → Competitors (docs/radar-competitors-plan.md 4): every tracked
// competitor with its rep counts and roster state, Add competitor, and a
// per-row menu (Refresh roster, Pause/Resume, Edit).
export function CompetitorsCard() {
  const { data, isLoading, error, refetch } =
    trpc.radar.getCompetitors.useQuery(undefined, {
      refetchOnMount: "always",
      // A roster scan started from this card finishes in minutes.
      refetchInterval: (q) =>
        q.state.data?.rosterScanActive ? 15_000 : false,
    });

  if (isLoading) return <CompetitorsCardSkeleton />;

  if (error || !data) {
    return (
      <Card className="gap-4 lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Competitors</CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorDisplay
            message={error?.message ?? "Couldn't load competitors."}
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        </CardContent>
      </Card>
    );
  }

  const active = data.competitors.filter((c) => c.active).length;

  return (
    <Card className="gap-4 lg:col-span-2">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base">
            Competitors
            {data.rosterScanActive && <Spinner size="sm" />}
          </CardTitle>
          <CardDescription>
            {`${active} active. Adding one starts a roster scan that finds its sales-facing people; the weekly refresh keeps every active competitor current. Paused competitors keep their reps and history but are not scanned.`}
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <ManageCategoriesDialog />
          <AddCompetitorDialog />
        </div>
      </CardHeader>
      <CardContent className="px-0">
        {data.competitors.length === 0 ? (
          <div className="px-4">
            <EmptyState
              icon={Building2}
              title="No competitors yet"
              description="Add a competitor by its LinkedIn company page."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Competitor</TableHead>
                  <TableHead className="text-right">Reps</TableHead>
                  <TableHead className="hidden text-right md:table-cell">
                    Monitored
                  </TableHead>
                  <TableHead>Roster</TableHead>
                  <TableHead className="hidden lg:table-cell">Added</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.competitors.map((c) => {
                  const href = safeLinkedInHref(c.linkedinUrl);
                  return (
                    <TableRow
                      key={c.id}
                      className={c.active ? undefined : "text-muted-foreground"}
                    >
                      <TableCell className="max-w-56 pl-4">
                        <div className="flex flex-wrap items-center gap-2">
                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-primary truncate font-medium underline-offset-4 hover:underline"
                            >
                              {c.name}
                            </a>
                          ) : (
                            <span className="truncate font-medium">
                              {c.name}
                            </span>
                          )}
                          {!c.active && <Badge variant="outline">Paused</Badge>}
                        </div>
                        {c.categories.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {c.categories.map((cat) => (
                              <CategoryChip
                                key={cat.id}
                                label={cat.label}
                                color={cat.color}
                              />
                            ))}
                          </div>
                        )}
                        {c.notes && (
                          <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">
                            {c.notes}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {c.activeReps}
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">
                        {c.monitoredReps}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {c.rosterRunning ? (
                          <Badge variant="secondary" className="gap-1.5">
                            <Spinner size="sm" />
                            Refreshing
                          </Badge>
                        ) : c.rosterRefreshedAt ? (
                          dayjs(c.rosterRefreshedAt).fromNow()
                        ) : (
                          <span className="text-muted-foreground">Never</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden text-xs whitespace-nowrap lg:table-cell">
                        {c.source === "seed"
                          ? "Built in"
                          : `${dayjs(c.createdAt).format("MMM D, YYYY")}${
                              c.addedByEmail ? ` · ${c.addedByEmail}` : ""
                            }`}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <CompetitorActionsMenu
                          competitor={c}
                          rosterScanActive={data.rosterScanActive}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
