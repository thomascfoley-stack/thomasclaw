"use client";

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
  const live = overview.lanes.filter((l) => !l.paused).length;

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-xl font-semibold md:text-2xl">SDR</h1>
        <p className="text-muted-foreground text-sm">
          Monaco sends; the SDR picks people, enrols them and keeps Linear
          current, inside the caps below. {overview.ptDate} (Pacific).
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Badge variant={overview.paused ? "destructive" : "secondary"}>
            {overview.paused ? "All lanes paused" : `${live} of ${overview.lanes.length} lanes on`}
          </Badge>
          <Badge variant="outline">
            {overview.configured.qstash ? "QStash schedules" : "Daily backstop only"}
          </Badge>
        </div>
      </div>
      <div className="flex min-h-11 items-center gap-3 rounded-md border px-3 py-2">
        <Label htmlFor="sdr-global" className="text-sm">
          Run scheduled lanes
        </Label>
        {setPaused.isPending ? <Spinner /> : null}
        <Switch
          id="sdr-global"
          checked={!overview.paused}
          disabled={setPaused.isPending}
          onCheckedChange={(on) => void setPaused.mutateAsync({ paused: !on }).catch(() => undefined)}
        />
      </div>
    </div>
  );
}
