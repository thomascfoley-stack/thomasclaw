"use client";

import { Check, Minus } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Badge } from "~/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { REP_STATUS_LABELS } from "~/server/radar/config";
import type { RepStatus } from "~/server/radar/types";
import { safeLinkedInHref } from "./radar-format";
import { RepActionsMenu } from "./rep-actions-menu";

type CompetitorReps = RouterOutputs["radar"]["getReps"]["competitors"][number];

export function CompetitorRepsTable({
  competitor,
  statusFilter,
}: {
  competitor: CompetitorReps;
  statusFilter: RepStatus | "all";
}) {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          {`${competitor.name} · ${competitor.activeReps} active · ${competitor.monitoredReps} monitored`}
          {!competitor.active && <Badge variant="outline">Paused</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {competitor.reps.length === 0 ? (
          <p className="text-muted-foreground px-4 text-sm">
            {statusFilter === "all"
              ? "No reps found yet."
              : `No ${REP_STATUS_LABELS[statusFilter].toLowerCase()} reps.`}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden md:table-cell">Title</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-center">Monitored</TableHead>
                <TableHead>Last signal</TableHead>
                <TableHead className="text-right">Signals 30d</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {competitor.reps.map((rep) => {
                const href =
                  safeLinkedInHref(rep.vanityUrl) ??
                  safeLinkedInHref(rep.linkedinUrl);
                return (
                  <TableRow key={rep.id}>
                    <TableCell className="max-w-48 pl-4">
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-primary block truncate font-medium underline-offset-4 hover:underline"
                        >
                          {rep.name}
                        </a>
                      ) : (
                        <span className="block truncate font-medium">
                          {rep.name}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {rep.isCeo && <Badge variant="destructive">CEO</Badge>}
                        {rep.roleLabel &&
                          !(rep.isCeo && rep.role === "ceo_founder") && (
                            <Badge variant="secondary">{rep.roleLabel}</Badge>
                          )}
                        {!rep.roleLabel && !rep.isCeo && (
                          <span className="text-muted-foreground text-xs">
                            —
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden max-w-64 truncate text-xs md:table-cell">
                      {rep.title ?? "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge
                          variant={
                            rep.status === "active" ? "outline" : "secondary"
                          }
                          title={
                            rep.status === "departed" && rep.departedToCompany
                              ? `Now at ${rep.departedToCompany}`
                              : `Since ${dayjs(rep.statusChangedAt).format("MMM D, YYYY")}`
                          }
                        >
                          {REP_STATUS_LABELS[rep.status]}
                        </Badge>
                        {rep.pinned && <Badge variant="outline">Pinned</Badge>}
                        {rep.recheckMisses > 0 && (
                          <Badge
                            variant="outline"
                            title="Missing from the last roster query; waiting for a profile re-check"
                          >
                            Unconfirmed
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-center">
                      {rep.monitored ? (
                        <Check
                          className="text-primary mx-auto size-4"
                          aria-label="Monitored"
                        />
                      ) : (
                        <Minus
                          className="text-muted-foreground mx-auto size-4"
                          aria-label="Not monitored"
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                      {rep.lastSignalAt ? (
                        <span
                          title={dayjs(rep.lastSignalAt).format(
                            "MMM D, YYYY h:mm A",
                          )}
                        >
                          {dayjs(rep.lastSignalAt).fromNow()}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {rep.signals30d}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <RepActionsMenu
                        repId={rep.id}
                        repName={rep.name}
                        status={rep.status}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
