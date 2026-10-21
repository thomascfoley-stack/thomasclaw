import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import dayjs from "~/lib/dayjs";

type HydraSync = RouterOutputs["radar"]["getSettings"]["hydra"];

// Where Radar's HydraDB mirror stands: the team's accounts, people, reps,
// signals, CEO leads, actions and scans are synced into one shared
// collection by every tick, and the agent's radar_search reads it.
export function HydraSyncCard({ hydra }: { hydra: HydraSync }) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Memory (HydraDB)</CardTitle>
        <CardDescription>
          Every account, person, rep, signal, CEO lead, action and scan is
          mirrored into HydraDB after each tick, so your agent can search Radar
          with radar_search.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!hydra.configured ? (
          <p className="flex items-start gap-2">
            <CircleAlert className="text-chart-4 mt-0.5 size-4 shrink-0" />
            <span>
              HydraDB is not configured (HYDRADB_API_KEY and HYDRADB_DATABASE):
              nothing is mirrored.
            </span>
          </p>
        ) : (
          <>
            <p className="flex items-start gap-2">
              {hydra.syncing ? (
                <Loader2 className="text-muted-foreground mt-0.5 size-4 shrink-0 animate-spin" />
              ) : hydra.syncedAt ? (
                <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" />
              ) : (
                <CircleAlert className="text-chart-4 mt-0.5 size-4 shrink-0" />
              )}
              <span>
                {hydra.syncing
                  ? "Syncing now"
                  : hydra.syncedAt
                    ? `Up to date as of ${dayjs(hydra.syncedAt).fromNow()}`
                    : "Not synced yet: the next tick (Sync now, a webhook or the daily cron) will start it"}
              </span>
            </p>
            {hydra.lastError ? (
              <p className="text-destructive flex items-start gap-2">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 break-words">
                  Last problem
                  {hydra.lastErrorAt
                    ? ` (${dayjs(hydra.lastErrorAt).fromNow()})`
                    : ""}
                  : {hydra.lastError}
                </span>
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
