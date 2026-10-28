"use client";

import { useState } from "react";
import { Archive } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { Spinner } from "~/components/ui/spinner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  ACCOUNT_MARK_LABELS,
  ACCOUNT_MARKS,
  type AccountMark,
} from "~/server/radar/config";
import { MarkedAccountRow } from "./marked-account-row";

const ALL = "all";

// Every marked account, filterable by mark, each with "Clear" to bring it
// back to the queue (docs/radar-marks.md).
export function MarkedAccountsSheet({
  onOpenAccount,
}: {
  onOpenAccount: (companyId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mark, setMark] = useState<AccountMark | typeof ALL>(ALL);
  const [search, setSearch] = useState("");
  const counts = trpc.radar.getMarkedAccounts.useQuery({ limit: 1 });
  const { data, isLoading, error, refetch } =
    trpc.radar.getMarkedAccounts.useQuery(
      {
        ...(mark !== ALL ? { mark } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      },
      { enabled: open },
    );
  const total = counts.data?.total ?? 0;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" className="min-h-11 sm:min-h-9">
          <Archive />
          {`Marked${total > 0 ? ` (${total})` : ""}`}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Marked accounts</SheetTitle>
          <SheetDescription>
            Hidden from the queue, the feed and Slack. Clear a mark to bring the
            account back with its full history.
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Select
              value={mark}
              onValueChange={(v) =>
                setMark(ACCOUNT_MARKS.find((m) => m === v) ?? ALL)
              }
            >
              <SelectTrigger
                className="h-11 w-full sm:h-9 sm:w-40"
                aria-label="Filter by mark"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{`All marks (${total})`}</SelectItem>
                {ACCOUNT_MARKS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {`${ACCOUNT_MARK_LABELS[m].label} (${counts.data?.counts[m] ?? 0})`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              className="h-11 sm:h-9"
              placeholder="Search accounts"
              aria-label="Search marked accounts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          ) : error || !data ? (
            <ErrorDisplay
              message={error?.message ?? "Couldn't load marked accounts."}
              retryText="Try again"
              onRetry={() => void refetch()}
            />
          ) : data.items.length === 0 ? (
            <EmptyState
              icon={Archive}
              title="Nothing marked"
              description="Mark accounts you already handled and they stop showing up."
            />
          ) : (
            <>
              <ul className="divide-border divide-y">
                {data.items.map((item) => (
                  <MarkedAccountRow
                    key={item.id}
                    item={item}
                    onOpen={(id) => {
                      setOpen(false);
                      onOpenAccount(id);
                    }}
                  />
                ))}
              </ul>
              {data.truncated && (
                <p className="text-muted-foreground text-xs">
                  Showing the newest 200. Search to find older ones.
                </p>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
