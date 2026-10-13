"use client";

import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { TIER_LABELS } from "~/server/radar/config";
import type { Tier } from "~/server/radar/types";
import { TierPill } from "./tier-pill";
import { IcpFitCell } from "./icp-fit-cell";

type AccountRow =
  RouterOutputs["radar"]["getAccounts"]["groups"]["super"][number];

export function TierAccountsTable({
  tier,
  rows,
  truncated,
  windowLabel,
  selectedCompanyId,
  onSelectCompany,
}: {
  tier: Tier;
  rows: AccountRow[];
  truncated: boolean;
  windowLabel: string;
  selectedCompanyId: string | null;
  onSelectCompany: (companyId: string) => void;
}) {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <TierPill tier={tier} />
          <span className="tabular-nums">
            {`${rows.length}${truncated ? "+" : ""} ${
              rows.length === 1 ? "account" : "accounts"
            }`}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <p className="text-muted-foreground px-4 text-sm">
            {`No ${TIER_LABELS[tier].toLowerCase()} accounts in the ${windowLabel}.`}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Company</TableHead>
                <TableHead>Why</TableHead>
                <TableHead className="hidden md:table-cell">
                  Competitors 30d
                </TableHead>
                <TableHead className="text-right">People reached</TableHead>
                <TableHead className="hidden text-right md:table-cell">
                  Signals 30d
                </TableHead>
                <TableHead>Last activity</TableHead>
                <TableHead className="pr-4">ICP fit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={
                    row.id === selectedCompanyId ? "selected" : undefined
                  }
                >
                  <TableCell className="max-w-48 pl-4">
                    <button
                      type="button"
                      onClick={() => onSelectCompany(row.id)}
                      className={cn(
                        "hover:text-primary block max-w-full truncate text-left font-medium underline-offset-4 hover:underline",
                        row.id === selectedCompanyId && "text-primary",
                      )}
                      title={`Show signals for ${row.name}`}
                    >
                      {row.name}
                    </button>
                  </TableCell>
                  <TableCell className="text-muted-foreground max-w-64 min-w-40 text-xs whitespace-normal">
                    {row.tierReason}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-48 text-xs whitespace-normal md:table-cell">
                    {row.competitors30d.join(", ") || "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.people30d}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {row.signals30d}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {row.lastSignalAt ? (
                      <span
                        title={dayjs(row.lastSignalAt).format(
                          "MMM D, YYYY h:mm A",
                        )}
                      >
                        {dayjs(row.lastSignalAt).fromNow()}
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="pr-4">
                    <IcpFitCell
                      companyId={row.id}
                      companyName={row.name}
                      icpFit={row.icpFit}
                      hasIcpBuyer={row.hasIcpBuyer}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {truncated && (
          <p className="text-muted-foreground px-4 pt-2 text-xs">
            Showing the 200 most recent. Narrow the window to see the rest.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
