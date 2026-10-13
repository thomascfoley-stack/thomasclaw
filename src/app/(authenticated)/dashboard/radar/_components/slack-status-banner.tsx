"use client";

import { MessageSquareWarning } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Button } from "~/components/ui/button";
import { plural } from "./radar-format";

type SlackSummary = RouterOutputs["radar"]["getSummary"]["slack"];

function bannerText(slack: SlackSummary): string | null {
  if (slack.status === "no_sender") {
    return `Slack publishing is paused: nobody is set as the sender. ${plural(
      slack.waitingSignals,
      "signal",
      "signals",
    )} waiting.`;
  }
  if (slack.status === "error") {
    const when = slack.lastErrorAt ? dayjs(slack.lastErrorAt).fromNow() : null;
    const detail = [slack.lastError ?? "unknown error", when]
      .filter(Boolean)
      .join(", ");
    return `Slack delivery failed (${detail}). Signals will be retried on the next run.`;
  }
  return null;
}

export function SlackStatusBanner({
  slack,
  onOpenSettings,
}: {
  slack: SlackSummary;
  onOpenSettings: () => void;
}) {
  const main = bannerText(slack);
  const unconfirmed =
    slack.unconfirmed > 0
      ? `${plural(slack.unconfirmed, "signal", "signals")} may not have reached Slack. Check ${slack.channelLabel} by hand; they are never re-sent.`
      : null;

  if (!main && !unconfirmed) return null;

  return (
    <div
      role="status"
      className="border-chart-4/30 bg-chart-4/10 text-foreground flex flex-col gap-3 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <MessageSquareWarning
          className="text-chart-4 mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-1">
          {main && <p>{main}</p>}
          {unconfirmed && (
            <p className="text-muted-foreground">{unconfirmed}</p>
          )}
        </div>
      </div>
      {slack.status !== "ok" && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 self-start sm:self-center"
          onClick={onOpenSettings}
        >
          Open Slack settings
        </Button>
      )}
    </div>
  );
}
