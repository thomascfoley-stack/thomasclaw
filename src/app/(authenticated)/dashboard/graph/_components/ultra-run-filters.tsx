"use client";

import { Zap } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import {
  NO_RUN_FILTER,
  runFilterCount,
  sessionKey,
  type UltraRunFilter,
} from "./ultra-run-filter";

type Run = NonNullable<
  RouterOutputs["trustclaw"]["getHydraGraph"]["runs"]
>[number];

const ALL = "__all";
const CONTROL = "h-11 w-full sm:h-8";
const TRIGGER =
  "w-full min-w-0 data-[size=default]:h-11 sm:data-[size=default]:h-8";

function runDate(run: Run): string | null {
  const at = run.startedAt ?? run.lastAt ?? run.firstAt;
  if (!at) return null;
  const day = dayjs(at);
  return day.isValid() ? day.format("MMM D") : null;
}

// Narrow the Ultra Agent graph to one run, one of its sessions, and a range
// of days. Sits beside the kind and source filters and composes with them.
export function UltraRunFilters({
  runs,
  sessions,
  filter,
  onChange,
}: {
  runs: Run[];
  // The session numbers of the chosen run.
  sessions: number[];
  filter: UltraRunFilter;
  onChange: (next: UltraRunFilter) => void;
}) {
  const active = runFilterCount(filter);
  const run = filter.run;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="bg-background/90 h-11 shadow-sm backdrop-blur sm:h-9"
        >
          <Zap className="size-4" />
          Runs
          {active > 0 && (
            <Badge className="ml-0.5 h-5 min-w-5 px-1.5">{active}</Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(24rem,calc(100vw-2rem))] space-y-4"
      >
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-foreground text-sm font-medium">Run</h3>
            {active > 0 && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() => onChange(NO_RUN_FILTER)}
              >
                Clear
              </Button>
            )}
          </div>
          <Select
            value={run ?? ALL}
            onValueChange={(value) =>
              onChange({
                ...filter,
                run: value === ALL ? null : value,
                session: null,
              })
            }
          >
            <SelectTrigger aria-label="Run" className={TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)]">
              <SelectItem value={ALL}>All runs</SelectItem>
              {runs.map((r) => {
                const date = runDate(r);
                return (
                  <SelectItem key={r.id} value={r.id}>
                    <span className="truncate">{r.topic ?? r.id}</span>
                    {date && (
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                        {date}
                      </span>
                    )}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {run !== null && (
            <Select
              value={filter.session ?? ALL}
              onValueChange={(value) =>
                onChange({ ...filter, session: value === ALL ? null : value })
              }
            >
              <SelectTrigger aria-label="Session" className={TRIGGER}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All sessions</SelectItem>
                {sessions.map((worker) => (
                  <SelectItem key={worker} value={sessionKey(run, worker)}>
                    Session {worker}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-foreground text-sm font-medium">Dates</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label
                htmlFor="ultra-run-from"
                className="text-muted-foreground text-xs"
              >
                From
              </Label>
              <Input
                id="ultra-run-from"
                type="date"
                value={filter.from}
                max={filter.to || undefined}
                className={CONTROL}
                onChange={(e) => onChange({ ...filter, from: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label
                htmlFor="ultra-run-to"
                className="text-muted-foreground text-xs"
              >
                To
              </Label>
              <Input
                id="ultra-run-to"
                type="date"
                value={filter.to}
                min={filter.from || undefined}
                className={CONTROL}
                onChange={(e) => onChange({ ...filter, to: e.target.value })}
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Both days included, in your local time.
          </p>
        </section>
      </PopoverContent>
    </Popover>
  );
}
