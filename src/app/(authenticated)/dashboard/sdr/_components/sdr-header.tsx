"use client";

import { KeyRound, Timer } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";

type Overview = RouterOutputs["sdr"]["getOverview"];

export function SdrHeader({ overview }: { overview: Overview }) {
  const utils = trpc.useUtils();
  const setPaused = trpc.sdr.setPaused.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const on = overview.lanes.filter((l) => !l.paused).length;
  const c = overview.configured;
  const keys =
    c.monacoKey && c.linearKey
      ? "Keys set"
      : c.monacoKey
        ? "Linear key missing"
        : "Monaco key missing";

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-xl font-semibold md:text-2xl">SDR</h1>
        <p className="text-muted-foreground max-w-2xl text-sm">
          Monaco sends. The SDR picks people, enrols them in a campaign and
          keeps Linear current, inside the caps on each lane. Today is{" "}
          {overview.ptDate} in Pacific time.
        </p>
        <div className="flex flex-wrap gap-2 pt-0.5">
          <Badge
            variant={
              overview.paused ? "destructive" : on > 0 ? "default" : "secondary"
            }
          >
            {overview.paused
              ? "Schedules off"
              : on === 0
                ? "No lane on yet"
                : `${on} of ${overview.lanes.length} lanes on`}
          </Badge>
          <Badge variant="outline">
            <Timer aria-hidden="true" />
            {c.qstash ? "QStash schedules" : "Daily backstop only"}
          </Badge>
          <Badge variant={c.monacoKey && c.linearKey ? "outline" : "secondary"}>
            <KeyRound aria-hidden="true" />
            {keys}
          </Badge>
        </div>
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2 sm:justify-start">
        <Label htmlFor="sdr-global" className="text-sm">
          Scheduled runs
        </Label>
        <span className="flex items-center gap-2">
          {setPaused.isPending ? <Spinner /> : null}
          <Switch
            id="sdr-global"
            checked={!overview.paused}
            disabled={setPaused.isPending}
            onCheckedChange={(enabled) =>
              void setPaused
                .mutateAsync({ paused: !enabled })
                .catch(() => undefined)
            }
          />
        </span>
      </div>
    </div>
  );
}
