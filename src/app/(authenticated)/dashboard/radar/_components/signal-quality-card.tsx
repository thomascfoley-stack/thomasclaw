"use client";

import { useState } from "react";
import { ListChecks, Send } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import dayjs from "~/lib/dayjs";
import { PostHeldSignalsDialog } from "./post-held-signals-dialog";
import { SignalQualityCardSkeleton } from "./signal-quality-card.skeleton";

// Settings → Signal quality (docs/competitor-radar.md 4.9): what the judge
// decided, "Re-check signals" and "Post held signals".
export function SignalQualityCard() {
  const [heldOpen, setHeldOpen] = useState(false);
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.radar.getSignalQuality.useQuery(undefined, {
      refetchOnMount: "always",
      refetchInterval: (query) =>
        query.state.data?.recheck.active ? 10_000 : false,
    });
  const recheck = trpc.radar.recheckSignals.useMutation({
    onSuccess: () => void utils.radar.invalidate(),
  });

  if (isLoading) return <SignalQualityCardSkeleton />;
  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load signal quality."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  const handleRecheck = async () => {
    try {
      const res = await recheck.mutateAsync({});
      if (res.alreadyActive) showInfoToast("A re-check is already running");
      else if (res.dispatched)
        showSuccessToast("Re-checking every stored signal");
      else showInfoToast("Re-check started in the background");
    } catch (e) {
      showTrpcErrorToast(e);
    }
  };

  const { judge, counts, recheck: progress } = data;
  const tiles = [
    { label: "Signals", value: counts.signal },
    { label: "Unjudged", value: counts.unjudged },
    { label: "Noise", value: counts.noise },
  ];

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Signal quality</CardTitle>
        <CardDescription>
          Every engagement is judged signal or noise before it counts toward
          tiers, CEO leads, alerts or Slack. Rules first, then the house model
          for what they leave open.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid grid-cols-3 gap-2">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-md border px-3 py-2">
              <dt className="text-muted-foreground text-xs">{t.label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{t.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground">
          {judge.configured
            ? `Judge: ${judge.modelId ?? judge.houseModelId} · ~$${judge.spentUsd.toFixed(2)} of $${judge.capUsd.toFixed(2)} in the last ${judge.windowHours} h.`
            : "Judge: no house model key (MOONSHOT_API_KEY or OPENROUTER_API_KEY). Rules only; undecided engagements stay unjudged and never post."}
        </p>
        <p className="text-muted-foreground">
          {progress.active
            ? `Re-check running: ${progress.remaining} left.`
            : progress.completedAt
              ? `Last re-check finished ${dayjs(progress.completedAt).fromNow()}${progress.requestedBy ? ` (${progress.requestedBy})` : ""}.`
              : "Never re-checked."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => void handleRecheck()}
            disabled={recheck.isPending || progress.active}
          >
            {recheck.isPending || progress.active ? (
              <Spinner />
            ) : (
              <ListChecks />
            )}
            Re-check signals
          </Button>
          <Button
            variant="outline"
            onClick={() => setHeldOpen(true)}
            disabled={data.held === 0}
          >
            <Send />
            {`Post held signals (${data.held})`}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          Re-check never re-posts what Slack already has. Held signals are
          engagements from a rep&apos;s first scan or a CEO-lead dig judged a
          signal: they post only when you press the button.
        </p>
      </CardContent>
      <PostHeldSignalsDialog
        held={data.held}
        open={heldOpen}
        onOpenChange={setHeldOpen}
      />
    </Card>
  );
}
