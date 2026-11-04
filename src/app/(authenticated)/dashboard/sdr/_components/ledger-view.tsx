"use client";

import { BookOpen } from "lucide-react";
import { useState } from "react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { SDR_LEDGER_KINDS, type SdrLedgerKind } from "~/server/sdr/types";
import { z } from "zod";
import { LedgerTableSkeleton } from "./ledger-table.skeleton";
import { SDR_LEDGER_INPUT, shortId, stamp } from "./sdr-format";

const kindSchema = z.enum(SDR_LEDGER_KINDS);

// The content-free ledger: one row per enrolment, stage move, opt-out, note,
// reply read, report and campaign action, keyed so a retried run (or a
// second click) cannot repeat it.
export function LedgerView() {
  const [kind, setKind] = useState<SdrLedgerKind | null>(null);
  const input = kind ? { ...SDR_LEDGER_INPUT, kind } : SDR_LEDGER_INPUT;
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.sdr.getLedger.useInfiniteQuery(input, {
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <Select
        value={kind ?? "all"}
        onValueChange={(v) => {
          const parsed = kindSchema.safeParse(v);
          setKind(parsed.success ? parsed.data : null);
        }}
      >
        <SelectTrigger className="w-full sm:w-56" aria-label="Kind">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Every kind</SelectItem>
          {SDR_LEDGER_KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {k.replace("_", " ")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {isLoading ? (
        <LedgerTableSkeleton />
      ) : error ? (
        <ErrorDisplay
          message={error.message}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Nothing recorded yet"
          description="Live runs add a row for every write they make."
        />
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Lane</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Card</TableHead>
                <TableHead>Sequence</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Code</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    {stamp(r.createdAt)}
                  </TableCell>
                  <TableCell>
                    {r.kind.replace("_", " ")}
                    {r.stage ? ` (${r.stage})` : ""}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.status === "failed" || r.status === "unknown"
                          ? "destructive"
                          : "secondary"
                      }
                    >
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {r.lane.replace("_", " ")}
                  </TableCell>
                  <TableCell
                    className="font-mono text-xs"
                    title={r.contactId ?? ""}
                  >
                    {shortId(r.contactId)}
                  </TableCell>
                  <TableCell
                    className="font-mono text-xs"
                    title={r.issueId ?? ""}
                  >
                    {shortId(r.issueId)}
                  </TableCell>
                  <TableCell
                    className="font-mono text-xs"
                    title={r.sequenceId ?? ""}
                  >
                    {shortId(r.sequenceId)}
                  </TableCell>
                  <TableCell
                    className="font-mono text-xs"
                    title={r.campaignId ?? ""}
                  >
                    {shortId(r.campaignId)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {r.reasonCode ?? ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {hasNextPage ? (
        <Button
          variant="outline"
          className="min-h-11 w-full sm:min-h-9 sm:w-auto"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? <Spinner /> : null}
          Older rows
        </Button>
      ) : null}
    </div>
  );
}
