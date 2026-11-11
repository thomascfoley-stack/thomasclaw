"use client";

import { ChevronDown } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { RunStatusBadge } from "./run-status-badge";
import { blockedText, countLabel, duration, stamp, tokens } from "./sdr-format";

type Run = RouterOutputs["sdr"]["getRuns"]["items"][number];

export function RunRow({ run, laneLabel }: { run: Run; laneLabel: string }) {
  const counts = Object.entries(run.counts);
  const used = run.inputTokens + run.outputTokens;
  return (
    <Collapsible className="rounded-md border">
      <CollapsibleTrigger className="hover:bg-muted/50 flex min-h-11 w-full flex-col gap-1.5 p-3 text-left text-sm sm:flex-row sm:items-center sm:gap-3">
        <RunStatusBadge status={run.status} mode={run.mode} />
        <span className="font-medium">{laneLabel}</span>
        <span className="text-muted-foreground">
          {stamp(run.startedAt)} · {run.trigger}
          {run.limitOverride !== null ? ` · limit ${run.limitOverride}` : ""}
          {run.finishedAt ? ` · ${duration(run.startedAt, run.finishedAt)}` : ""}
        </span>
        {run.status === "blocked" ? (
          <span className="text-destructive min-w-0 truncate">{blockedText(run.blockedReason)}</span>
        ) : null}
        <ChevronDown className="text-muted-foreground ml-auto hidden size-4 shrink-0 sm:block" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t p-3 text-sm">
        {run.error ? (
          <pre className="text-destructive overflow-x-auto text-xs whitespace-pre-wrap">{run.error}</pre>
        ) : null}
        {run.lines.length > 0 ? (
          <ul className="space-y-1">
            {run.lines.map((line, i) => (
              <li key={i} className="min-w-0 break-words">
                {line}
              </li>
            ))}
          </ul>
        ) : null}
        {counts.length > 0 ? (
          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {counts.map(([k, v]) => (
              <span key={k}>
                {countLabel(k)}: <span className="text-foreground tabular-nums">{v}</span>
              </span>
            ))}
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          Tokens {tokens(used)} of {tokens(run.tokenBudget)}
          {run.startedByEmail ? ` · started by ${run.startedByEmail}` : ""}
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
