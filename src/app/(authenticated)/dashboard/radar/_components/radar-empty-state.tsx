"use client";

import { MessageSquare, Radar } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";
import { Button } from "~/components/ui/button";
import { RunScanButton } from "./run-scan-button";
import { RefreshRosterButton } from "./refresh-roster-button";

export function RadarEmptyState({
  apifyConfigured,
  senderSet,
  onOpenSettings,
}: {
  apifyConfigured: boolean;
  senderSet: boolean;
  onOpenSettings: () => void;
}) {
  return (
    <EmptyState
      icon={Radar}
      title="No completed scan yet"
      description="Set up Slack, load the competitor roster, then run the first scan. The first scan is a baseline: it fills the dashboard and posts one summary to Slack."
      className="py-10"
      action={
        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          {!senderSet && (
            <Button variant="outline" onClick={onOpenSettings}>
              <MessageSquare />
              Set a Slack sender
            </Button>
          )}
          <RefreshRosterButton />
          <RunScanButton disabled={!apifyConfigured} label="Run first scan" />
        </div>
      }
    />
  );
}
